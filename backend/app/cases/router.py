import csv
from io import StringIO

from fastapi import APIRouter, Depends, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import error, paginate, require, tenant_item
from ..case_search import FINISHED_STATUSES, CaseFilters, case_query
from ..database import get_db, utcnow
from ..permissions import can
from ..schemas import is_security_rule
from ..services import audit, validate_case
from ..storage import signed_url
from ..workers import request_missing_information, run_pipeline
from . import responses

router = APIRouter(tags=["cases"])


def case_filters(
    q: str | None,
    status: str | None,
    risk_level: str | None,
    case_type_id: str | None,
    mailbox_id: str | None,
    completeness_min: float | None,
    completeness_max: float | None,
    sort_by: str,
    sort_direction: str,
) -> CaseFilters:
    return CaseFilters(
        q=q,
        status=status,
        risk_level=risk_level,
        case_type_id=case_type_id,
        mailbox_id=mailbox_id,
        completeness_min=completeness_min,
        completeness_max=completeness_max,
        sort_by=sort_by,
        sort_direction=sort_direction,
    )


@router.get("/api/v1/cases", response_model=responses.CaseListOut)
def list_cases(
    page: int = 1,
    page_size: int = 25,
    q: str | None = None,
    status: str | None = None,
    risk_level: str | None = None,
    case_type_id: str | None = None,
    mailbox_id: str | None = None,
    completeness_min: float | None = None,
    completeness_max: float | None = None,
    sort_by: str = "updated_at",
    sort_direction: str = "desc",
    scope: str | None = None,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)
    filters = case_filters(
        q,
        status,
        risk_level,
        case_type_id,
        mailbox_id,
        completeness_min,
        completeness_max,
        sort_by,
        sort_direction,
    )
    stmt = case_query(user.organization_id, filters)
    finished_hidden = 0
    if scope == "open" and not status:
        # The work list: finished cases are left out, and counted so the screen can say so.
        # A status asked for by name wins: "show me the complete ones" must still answer.
        finished = models.Case.status.in_(FINISHED_STATUSES)
        finished_hidden = (
            db.scalar(
                select(func.count()).select_from(stmt.where(finished).order_by(None).subquery())
            )
            or 0
        )
        stmt = stmt.where(~finished)
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    items = db.scalars(stmt.offset((page - 1) * page_size).limit(page_size)).all()
    waiting = set(
        db.scalars(
            select(models.PipelineExecution.case_id).where(
                models.PipelineExecution.case_id.in_([item.id for item in items] or [""]),
                models.PipelineExecution.status == "waiting",
            )
        )
    )
    return {
        "items": [
            {
                **jsonable_encoder(item),
                # A run put off because the AI engine was busy: the case is not stuck.
                "retry_scheduled": item.id in waiting,
            }
            for item in items
        ],
        "page": page,
        "page_size": page_size,
        "total": total,
        "finished_hidden": finished_hidden,
    }


@router.get("/api/v1/cases/export", response_class=responses.CsvResponse)
def export_cases(
    q: str | None = None,
    status: str | None = None,
    risk_level: str | None = None,
    case_type_id: str | None = None,
    mailbox_id: str | None = None,
    completeness_min: float | None = None,
    completeness_max: float | None = None,
    sort_by: str = "updated_at",
    sort_direction: str = "desc",
    user: models.User = Depends(require("cases.export")),
    db: Session = Depends(get_db),
):
    filters = case_filters(
        q,
        status,
        risk_level,
        case_type_id,
        mailbox_id,
        completeness_min,
        completeness_max,
        sort_by,
        sort_direction,
    )
    items = db.scalars(case_query(user.organization_id, filters).limit(10000)).all()
    output = StringIO()
    writer = csv.writer(output, delimiter=";")
    writer.writerow(
        [
            "Référence",
            "Dossier",
            "Expéditeur",
            "Statut",
            "Complétude",
            "Risque",
            "Reçu le",
        ]
    )
    for item in items:
        writer.writerow(
            [
                item.external_reference,
                item.title,
                item.sender_email,
                item.status,
                item.completeness_score,
                item.risk_level,
                item.received_at.isoformat(),
            ]
        )
    audit(
        db,
        user.organization_id,
        "cases_exported",
        "case",
        "bulk",
        "Export CSV des dossiers",
        user_id=user.id,
        after={"count": len(items), "filters": filters.__dict__},
    )
    db.commit()
    return responses.CsvResponse(
        content="\ufeff" + output.getvalue(),
        headers={"Content-Disposition": 'attachment; filename="dossiers-mailpilot.csv"'},
    )


@router.get("/api/v1/cases/views", response_model=responses.SavedViewListOut)
def saved_views(
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    items = db.scalars(
        select(models.SavedView)
        .where(
            models.SavedView.organization_id == user.organization_id,
            ((models.SavedView.user_id == user.id) | (models.SavedView.is_shared.is_(True))),
        )
        .order_by(models.SavedView.name)
    ).all()
    return {
        "items": items,
        "page": 1,
        "page_size": len(items),
        "total": len(items),
    }


@router.post("/api/v1/cases/views", response_model=responses.SavedViewOut)
def create_saved_view(
    body: schemas.SavedViewIn,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    if body.is_shared and not can(user, "views.share"):
        error(
            "unauthorized_action",
            "Votre profil ne permet pas de partager une vue",
            403,
        )
    item = models.SavedView(
        organization_id=user.organization_id,
        user_id=user.id,
        **body.model_dump(),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "saved_view_created",
        "saved_view",
        item.id,
        "Vue de dossiers enregistrée",
        user_id=user.id,
    )
    db.commit()
    return item


@router.delete("/api/v1/cases/views/{view_id}", status_code=204)
def delete_saved_view(
    view_id: str,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.SavedView, view_id, user)
    if item.user_id != user.id and not can(user, "views.share"):
        error(
            "unauthorized_action",
            "Cette vue appartient à un autre utilisateur",
            403,
        )
    audit(
        db,
        user.organization_id,
        "saved_view_deleted",
        "saved_view",
        item.id,
        "Vue de dossiers supprimée",
        user_id=user.id,
    )
    db.delete(item)
    db.commit()
    return Response(status_code=204)


@router.get("/api/v1/cases/{case_id}", response_model=schemas.CaseDetail)
def case_detail(
    case_id: str,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(
            models.FieldDefinition.case_type_id == case.case_type_id,
            models.FieldDefinition.is_active.is_(True),
        )
        .order_by(models.FieldDefinition.order_index)
    ).all()
    extracted = db.scalars(
        select(models.ExtractedFieldValue).where(models.ExtractedFieldValue.case_id == case.id)
    ).all()
    by_field = {value.field_definition_id: value for value in extracted}
    values = [
        {
            "field_id": field.id,
            "key": field.key,
            "label": field.label,
            "field_type": field.field_type,
            "required": field.required,
            "value": by_field.get(field.id),
        }
        for field in fields
    ]
    attachments = db.scalars(
        select(models.Attachment)
        .where(models.Attachment.case_id == case.id)
        .order_by(models.Attachment.created_at)
    ).all()
    documents = db.scalars(
        select(models.GeneratedDocument)
        .where(models.GeneratedDocument.case_id == case.id)
        .order_by(models.GeneratedDocument.created_at.desc())
    ).all()
    citations = db.execute(
        select(models.ProcedureCitation, models.ProcedureDocument)
        .outerjoin(
            models.ProcedureDocument,
            models.ProcedureDocument.id == models.ProcedureCitation.procedure_document_id,
        )
        .where(models.ProcedureCitation.case_id == case.id)
        .order_by(models.ProcedureCitation.score.desc())
    ).all()
    executions = db.scalars(
        select(models.PipelineExecution)
        .where(models.PipelineExecution.case_id == case.id)
        .order_by(models.PipelineExecution.created_at.desc())
    ).all()
    pipeline = [
        {
            "id": execution.id,
            "status": execution.status,
            "trigger": execution.trigger,
            "requested_steps": execution.requested_steps,
            "started_at": execution.started_at or execution.created_at,
            "finished_at": execution.finished_at,
            "error": execution.error,
            "steps": db.scalars(
                select(models.PipelineStep)
                .where(models.PipelineStep.execution_id == execution.id)
                .order_by(models.PipelineStep.created_at)
            ).all(),
        }
        for execution in executions
    ]
    emails = db.scalars(
        select(models.EmailMessage)
        .where(models.EmailMessage.case_id == case.id)
        .order_by(models.EmailMessage.received_at)
    ).all()
    validations = db.scalars(
        select(models.ValidationResult)
        .where(models.ValidationResult.case_id == case.id)
        .order_by(models.ValidationResult.created_at.desc())
    ).all()
    reviews = db.scalars(
        select(models.HumanReview)
        .where(models.HumanReview.case_id == case.id)
        .order_by(models.HumanReview.created_at.desc())
    ).all()
    templates = db.scalars(
        select(models.DocumentTemplate)
        .where(
            models.DocumentTemplate.organization_id == user.organization_id,
            models.DocumentTemplate.status == "published",
        )
        .order_by(models.DocumentTemplate.name)
    ).all()
    audit_events = db.scalars(
        select(models.AuditEvent)
        .where(models.AuditEvent.case_id == case.id)
        .order_by(models.AuditEvent.created_at.desc())
    ).all()
    return {
        "case": case,
        "case_type": db.get(models.CaseType, case.case_type_id),
        "emails": emails,
        "attachments": [
            {
                "id": item.id,
                "filename": item.filename,
                "mime_type": item.mime_type,
                "size": item.size,
                "status": item.extraction_status,
                "document_type": item.document_type,
                "page_count": item.page_count,
                "security_reason": (item.metadata_ or {}).get("security_reason"),
                "antivirus_status": (item.metadata_ or {}).get("antivirus_status"),
                "download_url": f"/api/v1/attachments/{item.id}/download",
            }
            for item in attachments
        ],
        "values": values,
        "validations": validations,
        "procedure_citations": [
            {
                "id": citation.id,
                "procedure_document_id": citation.procedure_document_id,
                "procedure_chunk_id": citation.procedure_chunk_id,
                "conclusion_key": citation.conclusion_key,
                "status": citation.status,
                "conclusion": citation.conclusion,
                "excerpt": citation.excerpt,
                "page": citation.page,
                "score": citation.score,
                "procedure_name": document.name if document else None,
                "procedure_version": document.version if document else None,
            }
            for citation, document in citations
        ],
        "reviews": reviews,
        "pipeline": pipeline,
        "documents": [
            {
                "id": item.id,
                "case_id": item.case_id,
                "template_id": item.template_id,
                "filename": item.filename,
                "status": item.generation_status,
                "generation_status": item.generation_status,
                "input_snapshot": item.input_snapshot,
                "errors": item.errors,
                "created_at": item.created_at,
                "updated_at": item.updated_at,
                "download_url": f"/api/v1/generated-documents/{item.id}/download",
            }
            for item in documents
        ],
        "templates": templates,
        "audit": audit_events,
    }


@router.patch("/api/v1/extracted-values/{value_id}", response_model=responses.ExtractedValueOut)
def correct_value(
    value_id: str,
    body: schemas.ValueCorrection,
    user: models.User = Depends(require("cases.edit")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.ExtractedFieldValue, value_id, user)
    before = {"display_value": item.display_value}
    item.display_value = body.display_value
    item.normalized_value = body.normalized_value
    item.status = "corrected"
    item.manually_corrected = True
    item.corrected_by = user.id
    item.corrected_at = utcnow()
    case = db.get(models.Case, item.case_id)
    if not case:
        error("not_found", "Dossier introuvable", 404)
    validate_case(db, case)
    audit(
        db,
        user.organization_id,
        "manual_correction",
        "extracted_value",
        item.id,
        "Valeur corrigée",
        case_id=case.id,
        user_id=user.id,
        before=before,
        after={
            "display_value": body.display_value,
            "comment": body.comment,
        },
    )
    db.commit()
    return item


@router.put("/api/v1/cases/{case_id}/values/{field_id}", response_model=responses.ExtractedValueOut)
def upsert_case_value(
    case_id: str,
    field_id: str,
    body: schemas.CaseValueCorrection,
    user: models.User = Depends(require("cases.edit")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    field = db.get(models.FieldDefinition, field_id)
    if not field or field.case_type_id != case.case_type_id:
        error(
            "field_not_found",
            "Ce champ n'appartient pas au type du dossier",
            404,
        )
    item = db.scalar(
        select(models.ExtractedFieldValue).where(
            models.ExtractedFieldValue.case_id == case.id,
            models.ExtractedFieldValue.field_definition_id == field.id,
        )
    )
    before = {"display_value": item.display_value} if item else None
    if not item:
        item = models.ExtractedFieldValue(
            case_id=case.id,
            field_definition_id=field.id,
            source_type=body.source_type,
            extraction_method="human",
            confidence=1,
        )
        db.add(item)
        db.flush()
    item.raw_value = body.display_value
    item.display_value = body.display_value
    item.normalized_value = body.normalized_value or {"value": body.display_value}
    item.confidence = 1
    item.source_type = body.source_type
    item.status = "corrected"
    item.manually_corrected = True
    item.corrected_by = user.id
    item.corrected_at = utcnow()
    validate_case(db, case)
    audit(
        db,
        user.organization_id,
        "manual_correction",
        "extracted_value",
        item.id,
        "Valeur renseignée manuellement",
        case_id=case.id,
        user_id=user.id,
        before=before,
        after={
            "field": field.key,
            "display_value": body.display_value,
            "comment": body.comment,
        },
    )
    db.commit()
    db.refresh(item)
    return item


@router.get("/api/v1/cases/{case_id}/attachments", response_model=list[responses.CaseAttachmentOut])
def case_attachments(
    case_id: str,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    tenant_item(db, models.Case, case_id, user)
    items = db.scalars(select(models.Attachment).where(models.Attachment.case_id == case_id)).all()
    return [
        {
            "id": item.id,
            "filename": item.filename,
            "mime_type": item.mime_type,
            "size": item.size,
            "status": item.extraction_status,
            "download_url": f"/api/v1/attachments/{item.id}/download",
        }
        for item in items
    ]


def attachment_pages(item: models.Attachment) -> list[str]:
    """Extracted text of an attachment, one entry per page."""
    pages = (item.metadata_ or {}).get("page_texts") or []
    if pages:
        return [str(page) for page in pages]
    return [item.extracted_text] if item.extracted_text else []


@router.get("/api/v1/attachments/{attachment_id}/text", response_model=responses.AttachmentTextOut)
def attachment_text(
    attachment_id: str,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    """Text the pipeline read from an attachment, so a reviewer can check the evidence.

    Only the extracted text is served: the original file is never rendered in the application.
    """
    item = tenant_item(db, models.Attachment, attachment_id, user)
    if item.extraction_status == "quarantined":
        error(
            "attachment_quarantined",
            "Cette pièce jointe est isolée et ne peut pas être consultée",
            423,
        )
    return {"id": item.id, "filename": item.filename, "pages": attachment_pages(item)}


@router.get("/api/v1/attachments/{attachment_id}/download", response_class=RedirectResponse)
def download_attachment(
    attachment_id: str,
    user: models.User = Depends(require("cases.download")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.Attachment, attachment_id, user)
    if item.extraction_status == "quarantined":
        error(
            "attachment_quarantined",
            "Cette pièce jointe est isolée et ne peut pas être téléchargée",
            423,
        )
    if not item.storage_key:
        error(
            "attachment_retention_deleted",
            "Cette pièce jointe a été supprimée selon la politique de rétention",
            410,
        )
    case = db.get(models.Case, item.case_id)
    audit(
        db,
        user.organization_id,
        "attachment_downloaded",
        "attachment",
        item.id,
        "Pièce jointe téléchargée",
        case_id=case.id if case else None,
        user_id=user.id,
        after={"filename": item.filename},
    )
    db.commit()
    return RedirectResponse(
        signed_url(item.storage_key),
        status_code=307,
        headers={"Cache-Control": "no-store"},
    )


@router.post("/api/v1/cases/{case_id}/pipeline", response_model=responses.PipelineQueuedOut)
@router.post("/api/v1/cases/{case_id}/reprocess", response_model=responses.PipelineQueuedOut)
def retry_pipeline(
    case_id: str,
    request: Request,
    step: str | None = None,
    user: models.User = Depends(require("cases.reprocess")),
    db: Session = Depends(get_db),
):
    from ..pipeline import PIPELINE_STEPS, create_execution

    case = tenant_item(db, models.Case, case_id, user)
    if step and step not in PIPELINE_STEPS:
        error("pipeline_step_invalid", f"Étape inconnue : {step}")
    execution = create_execution(
        db,
        case,
        trigger="manual",
        requested_by=user.id,
        steps=[step] if step else None,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    task = run_pipeline.delay(case.id, execution.id)
    audit(
        db,
        user.organization_id,
        "pipeline_queued",
        "pipeline_execution",
        execution.id,
        "Pipeline mis en file",
        case_id=case.id,
        user_id=user.id,
        after={"steps": execution.requested_steps},
    )
    db.commit()
    return {
        "task_id": task.id,
        "execution_id": execution.id,
        "status": "queued",
        "steps": execution.requested_steps,
    }


@router.post(
    "/api/v1/cases/{case_id}/request-information",
    response_model=responses.InformationRequestQueuedOut,
)
def request_information(
    case_id: str,
    body: schemas.InformationRequest,
    user: models.User = Depends(require("cases.contact")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    if not case.mailbox_id:
        error(
            "mailbox_missing",
            "Ce dossier n'est associé à aucune boîte e-mail",
        )
    from .. import routing

    routing.refuse_unchosen(case)
    fields = body.fields
    if not fields:
        definitions = db.scalars(
            select(models.FieldDefinition).where(
                models.FieldDefinition.case_type_id == case.case_type_id,
                models.FieldDefinition.required.is_(True),
                models.FieldDefinition.is_active.is_(True),
            )
        ).all()
        values = set(
            db.scalars(
                select(models.ExtractedFieldValue.field_definition_id).where(
                    models.ExtractedFieldValue.case_id == case.id
                )
            ).all()
        )
        fields = [field.label for field in definitions if field.id not in values]
    if not fields:
        error("nothing_missing", "Aucune information manquante à demander")
    task = request_missing_information.delay(
        case.id,
        fields,
        user.id,
        body.comment,
    )
    audit(
        db,
        user.organization_id,
        "information_request_queued",
        "case",
        case.id,
        "Demande de complément mise en file",
        case_id=case.id,
        user_id=user.id,
        after={"fields": fields},
    )
    db.commit()
    return {"task_id": task.id, "status": "queued", "fields": fields}


@router.post(
    "/api/v1/cases/{case_id}/send-warning",
    response_model=responses.InformationRequestQueuedOut,
)
def send_warning(
    case_id: str,
    body: schemas.InformationRequest,
    user: models.User = Depends(require("cases.contact")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    if not case.mailbox_id:
        error(
            "mailbox_missing",
            "Ce dossier n'est associé à aucune boîte e-mail",
        )
    fields = body.fields or ["justificatifs ou explications complémentaires"]
    task = request_missing_information.delay(
        case.id,
        fields,
        user.id,
        body.comment,
        "warning",
    )
    case.status = "warning_sent"
    audit(
        db,
        user.organization_id,
        "warning_sent",
        "case",
        case.id,
        "Avertissement mis en file pour le fournisseur",
        case_id=case.id,
        user_id=user.id,
        after={"fields": fields, "comment": body.comment},
    )
    db.commit()
    return {"task_id": task.id, "status": "queued", "fields": fields}


def decide_case(
    db: Session,
    case: models.Case,
    user: models.User,
    decision: str,
    comment: str,
    notify_sender: bool = False,
):
    from .. import routing
    from ..exceptions.router import person
    from ..reviews.router import already_announced

    routing.refuse_unchosen(case)

    reviews = list(
        db.scalars(
            select(models.HumanReview)
            .where(
                models.HumanReview.case_id == case.id,
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
            .with_for_update()
        ).all()
    )
    if not can(user, "decisions.override"):
        # Deciding on the case closes its reviews: a reviewer only closes what the review
        # screen would let them decide, never what a colleague holds.
        for review in reviews:
            holder = next(
                (
                    owner
                    for owner in (review.locked_by, review.assigned_to)
                    if owner and owner != user.id
                ),
                None,
            )
            if holder:
                error(
                    "review_held_by_another",
                    f"La décision sur ce dossier est prise en charge par {person(db, holder)}",
                    409,
                )
        if not reviews:
            error(
                "unauthorized_action",
                "Aucune décision à prendre ne vous est ouverte sur ce dossier",
                403,
            )
    previous = case.status
    quiet = already_announced(previous, decision, reviews)
    case.status = decision
    case.completed_at = (case.completed_at if quiet else None) or utcnow()
    case.current_step = "human_decision"
    for review in reviews:
        # Said on the review too: its history is read by review, not by case.
        audit(
            db,
            user.organization_id,
            "review_decided",
            "review",
            review.id,
            "Décision close par l’approbation du dossier"
            if decision == "approved"
            else "Décision close par le rejet du dossier",
            case_id=case.id,
            user_id=user.id,
            before={"status": review.status},
            after={"status": "resolved", "decision": decision, "comment": comment},
        )
        review.status = "resolved"
        review.decision = decision
        review.comment = comment
        review.resolved_at = utcnow()
        review.assigned_to = review.assigned_to or user.id
        review.locked_by = user.id
        review.locked_at = review.locked_at or utcnow()
    audit(
        db,
        user.organization_id,
        f"case_{decision}",
        "case",
        case.id,
        "Dossier approuvé" if decision == "approved" else "Dossier rejeté",
        case_id=case.id,
        user_id=user.id,
        before={"status": previous},
        after={
            "status": decision,
            "comment": comment,
            "reviews_resolved": len(reviews),
            "already_announced": quiet,
        },
    )
    from ..integrations.service import queue_event

    deliveries = [] if quiet else queue_event(db, case, f"case.{decision}")
    db.commit()
    if deliveries:
        from ..workers import deliver_integration_event

        for delivery in deliveries:
            deliver_integration_event.delay(delivery.id)
    notified = False
    if decision == "approved" and notify_sender and not quiet:
        from ..mail import queue_completion_notice

        notified = queue_completion_notice(case, user.id)
    return {
        "id": case.id,
        "reference": case.external_reference,
        "status": case.status,
        "reviews_resolved": len(reviews),
        "sender_notified": notified,
        "already_announced": quiet,
    }


@router.get(
    "/api/v1/cases/{case_id}/case-type-options", response_model=list[schemas.CaseTypeOption]
)
def case_type_options(
    case_id: str,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
) -> list[dict]:
    """The case types this case may be: those its mailbox opens."""
    from .. import routing

    case = tenant_item(db, models.Case, case_id, user)
    mailbox = db.get(models.Mailbox, case.mailbox_id) if case.mailbox_id else None
    current = db.get(models.CaseType, case.case_type_id)
    family = current.family_id if current else None
    return [
        {
            "id": item.id,
            "name": item.name,
            "description": item.description or "",
            "current": item.family_id == family,
        }
        for item in (routing.candidates(db, mailbox) if mailbox else [])
    ]


@router.put("/api/v1/cases/{case_id}/case-type", response_model=responses.PipelineQueuedOut)
def choose_case_type(
    case_id: str,
    body: schemas.CaseTypeChoice,
    request: Request,
    user: models.User = Depends(require("decisions.decide")),
    db: Session = Depends(get_db),
):
    """Say which case type a case is: chosen where the AI engine was not sure, or corrected
    where it was wrong. What was read with the fields of the other type is dropped, and the
    case is treated again from its e-mails and documents."""
    from .. import routing
    from ..pipeline import create_execution

    case = tenant_item(db, models.Case, case_id, user)
    mailbox = db.get(models.Mailbox, case.mailbox_id) if case.mailbox_id else None
    allowed = {item.id: item for item in (routing.candidates(db, mailbox) if mailbox else [])}
    chosen = allowed.get(body.case_type_id)
    if chosen is None:
        error(
            "case_type_not_offered",
            "Ce type de dossier n’est pas ouvert par la boîte de ce dossier",
            422,
        )
    if case.status in {"approved", "rejected", "completed"}:
        error("case_already_decided", "Ce dossier est déjà décidé", 409)
    before = {"case_type_id": case.case_type_id, "type_choice": case.type_choice}
    if chosen.id != case.case_type_id:
        # What was read and checked with the fields of the other type goes; what the
        # security checks found about the documents stays.
        db.query(models.ExtractedFieldValue).filter_by(case_id=case.id).delete()
        for result in db.scalars(
            select(models.ValidationResult).where(models.ValidationResult.case_id == case.id)
        ):
            if not is_security_rule(result.rule_key):
                db.delete(result)
        case.completeness_score = 0
    case.case_type_id = chosen.id
    case.type_choice = "human"
    # A person vouched for the request by naming its type: it is not judged off topic.
    case.relevance = "confirmed"
    case.status = "processing"
    routing.withdraw_request(db, case, f"Type choisi : {chosen.name}", user.id)
    execution = create_execution(
        db,
        case,
        trigger="manual",
        requested_by=user.id,
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    audit(
        db,
        user.organization_id,
        "case_type_changed",
        "case",
        case.id,
        "Type de dossier choisi par une personne",
        case_id=case.id,
        user_id=user.id,
        before=before,
        after={"case_type_id": chosen.id, "type_choice": "human"},
    )
    # Written before the work is handed over: the worker must read the person's choice.
    db.commit()
    task = run_pipeline.delay(case.id, execution.id)
    return {
        "task_id": task.id,
        "execution_id": execution.id,
        "status": "queued",
        "steps": execution.requested_steps,
    }


@router.post("/api/v1/cases/{case_id}/requalify", response_model=responses.PipelineQueuedOut)
def requalify_case(
    case_id: str,
    request: Request,
    user: models.User = Depends(require("decisions.decide")),
    db: Session = Depends(get_db),
):
    """Say that a message filed as off topic is a real request: it becomes a case like any
    other, judged on what it holds and what it lacks. The automatic judgement no longer
    applies to it."""
    from .. import off_topic
    from ..pipeline import create_execution

    case = tenant_item(db, models.Case, case_id, user)
    if case.status != off_topic.STATUS:
        error("case_not_off_topic", "Ce dossier n’est pas classé hors sujet", 409)
    case.relevance = "confirmed"
    case.status = "processing"
    execution = create_execution(
        db,
        case,
        trigger="manual",
        requested_by=user.id,
        steps=["completeness", "decision", "automatic_response"],
        correlation_id=getattr(request.state, "correlation_id", None),
    )
    audit(
        db,
        user.organization_id,
        "case_requalified",
        "case",
        case.id,
        "Message hors sujet requalifié en dossier",
        case_id=case.id,
        user_id=user.id,
        before={"status": off_topic.STATUS},
        after={"relevance": "confirmed"},
    )
    # Written before the work is handed over: the worker must read the person's word.
    db.commit()
    task = run_pipeline.delay(case.id, execution.id)
    return {
        "task_id": task.id,
        "execution_id": execution.id,
        "status": "queued",
        "steps": execution.requested_steps,
    }


@router.post("/api/v1/cases/{case_id}/approve", response_model=responses.CaseDecisionOut)
def approve_case(
    case_id: str,
    body: schemas.DecisionComment,
    user: models.User = Depends(require("decisions.decide")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    return decide_case(db, case, user, "approved", body.comment, body.notify_sender)


@router.post("/api/v1/cases/{case_id}/reject", response_model=responses.CaseDecisionOut)
def reject_case(
    case_id: str,
    body: schemas.DecisionComment,
    user: models.User = Depends(require("decisions.decide")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    return decide_case(db, case, user, "rejected", body.comment)


@router.get(
    "/api/v1/cases/{case_id}/pipeline",
    response_model=schemas.PipelineRunPage,
)
def pipeline_runs(
    case_id: str,
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("cases.view")),
    db: Session = Depends(get_db),
):
    tenant_item(db, models.Case, case_id, user)
    result = paginate(
        db,
        select(models.PipelineExecution)
        .where(models.PipelineExecution.case_id == case_id)
        .order_by(models.PipelineExecution.created_at.desc(), models.PipelineExecution.id),
        page,
        page_size,
    )
    executions = result["items"]
    # The steps of the page, read at once rather than run by run.
    steps: dict[str, list[models.PipelineStep]] = {}
    for step in db.scalars(
        select(models.PipelineStep)
        .where(models.PipelineStep.execution_id.in_([item.id for item in executions] or [""]))
        .order_by(models.PipelineStep.created_at)
    ):
        steps.setdefault(step.execution_id, []).append(step)
    return {
        **result,
        "items": [
            {
                "id": execution.id,
                "status": execution.status,
                "trigger": execution.trigger,
                "requested_steps": execution.requested_steps,
                "started_at": execution.started_at,
                "finished_at": execution.finished_at,
                "error": execution.error,
                "steps": steps.get(execution.id, []),
            }
            for execution in executions
        ],
    }
