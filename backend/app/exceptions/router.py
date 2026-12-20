from datetime import timedelta

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import allow, current_user, error, paginated, tenant_item
from ..database import get_db, utcnow
from ..services import audit, validate_case
from .service import refresh_organization

router = APIRouter(prefix="/api/v1/exceptions", tags=["exceptions"])

TYPE_LABELS = {
    "low_confidence": "Faible confiance",
    "missing_document": "Document absent",
    "unreadable_document": "Document illisible",
    "source_inconsistency": "Incohérence entre sources",
    "iban_changed": "IBAN nouveau ou modifié",
    "holder_mismatch": "Titulaire incohérent",
    "potential_duplicate": "Doublon potentiel",
    "prompt_injection": "Instruction malveillante",
    "pipeline_error": "Pipeline en erreur",
    "sync_error": "Synchronisation en erreur",
    "credential_expiring": "Secret de connexion bientôt expiré",
    "automatic_reply_blocked": "Réponse automatique bloquée",
    "sla_breach": "Dépassement de SLA",
}


def _out(db: Session, item: models.OperationalException) -> dict:
    case = db.get(models.Case, item.case_id) if item.case_id else None
    comments = db.scalars(
        select(models.ExceptionComment)
        .where(models.ExceptionComment.exception_id == item.id)
        .order_by(models.ExceptionComment.created_at)
    ).all()
    events = db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.organization_id == item.organization_id,
            models.AuditEvent.entity_type == "operational_exception",
            models.AuditEvent.entity_id == item.id,
        )
        .order_by(models.AuditEvent.created_at.desc())
    ).all()
    return {
        **schemas.OperationalExceptionOut.model_validate(item).model_dump(),
        "case_reference": case.external_reference if case else None,
        "case_title": case.title if case else None,
        "comments": comments,
        "history": [
            {
                "id": event.id,
                "event_type": event.event_type,
                "message": event.message,
                "created_at": event.created_at.isoformat(),
                "user_id": event.user_id,
            }
            for event in events
        ],
    }


@router.get("", response_model=schemas.OperationalExceptionPage)
def list_exceptions(
    q: str = "",
    status: str = "open",
    exception_type: str = "",
    risk_level: str = "",
    priority: str = "",
    assigned_to: str = "",
    sort_by: str = "priority",
    sort_direction: str = "desc",
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    items = list(
        db.scalars(
            select(models.OperationalException).where(
                models.OperationalException.organization_id == user.organization_id
            )
        ).all()
    )
    if status:
        items = [item for item in items if item.status == status]
    if exception_type:
        items = [item for item in items if item.exception_type == exception_type]
    if risk_level:
        items = [item for item in items if item.risk_level == risk_level]
    if priority:
        items = [item for item in items if item.priority == priority]
    if assigned_to:
        items = [
            item
            for item in items
            if (assigned_to == "unassigned" and not item.assigned_to)
            or item.assigned_to == assigned_to
        ]
    enriched = [_out(db, item) for item in items]
    if q:
        needle = q.casefold()
        enriched = [
            item
            for item in enriched
            if needle
            in " ".join(
                [
                    item["cause"],
                    item.get("case_reference") or "",
                    item.get("case_title") or "",
                    TYPE_LABELS.get(item["exception_type"], item["exception_type"]),
                ]
            ).casefold()
        ]
    priority_order = {"low": 0, "normal": 1, "high": 2, "urgent": 3}
    if sort_by == "priority":
        enriched.sort(
            key=lambda item: priority_order.get(item["priority"], 0),
            reverse=sort_direction != "asc",
        )
    elif sort_by == "sla_due_at":
        enriched.sort(
            key=lambda item: item.get("sla_due_at") or "9999-12-31",
            reverse=sort_direction == "desc",
        )
    else:
        enriched.sort(
            key=lambda item: item.get(sort_by) or "",
            reverse=sort_direction == "desc",
        )
    return paginated(enriched, page, page_size)


@router.post("/refresh")
def refresh(
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    created = refresh_organization(db, user.organization_id)
    audit(
        db,
        user.organization_id,
        "exceptions_refreshed",
        "organization",
        user.organization_id,
        "Centre des exceptions actualisé",
        user_id=user.id,
        after={"created": created},
    )
    db.commit()
    return {"created": created}


@router.get("/views", response_model=list[schemas.ExceptionSavedViewOut])
def list_views(
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> list[models.ExceptionSavedView]:
    return list(
        db.scalars(
            select(models.ExceptionSavedView)
            .where(
                models.ExceptionSavedView.organization_id == user.organization_id,
                (
                    (models.ExceptionSavedView.user_id == user.id)
                    | (models.ExceptionSavedView.is_shared.is_(True))
                ),
            )
            .order_by(models.ExceptionSavedView.name)
        ).all()
    )


@router.post("/views", response_model=schemas.ExceptionSavedViewOut)
def save_view(
    body: schemas.ExceptionSavedViewIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> models.ExceptionSavedView:
    item = models.ExceptionSavedView(
        organization_id=user.organization_id,
        user_id=user.id,
        **body.model_dump(),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "exception_view_created",
        "exception_saved_view",
        item.id,
        "Vue d’exceptions enregistrée",
        user_id=user.id,
        after={"name": item.name, "filters": item.filters},
    )
    db.commit()
    return item


@router.delete("/views/{view_id}", status_code=204)
def delete_view(
    view_id: str,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> Response:
    item = tenant_item(db, models.ExceptionSavedView, view_id, user)
    if item.user_id != user.id and user.role != "admin":
        error("unauthorized_action", "Seul le propriétaire peut supprimer cette vue.", 403)
    db.delete(item)
    db.commit()
    return Response(status_code=204)


@router.post("/bulk")
def bulk_action(
    body: schemas.ExceptionBulkIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    items = [tenant_item(db, models.OperationalException, item_id, user) for item_id in body.ids]
    if body.action == "assign":
        if body.user_id:
            assignee = tenant_item(db, models.User, body.user_id, user)
            if not assignee.is_active:
                error("inactive_assignee", "Cet utilisateur est désactivé.")
        for item in items:
            item.assigned_to = body.user_id
    elif body.action == "priority":
        if not body.priority:
            error("priority_required", "Choisissez une priorité.")
        for item in items:
            item.priority = body.priority
    else:
        if not body.resolution or len(body.resolution.strip()) < 2:
            error("resolution_required", "Expliquez la résolution.")
        for item in items:
            _resolve(db, item, user, body.resolution, True)
    for item in items:
        audit(
            db,
            user.organization_id,
            f"exception_bulk_{body.action}",
            "operational_exception",
            item.id,
            "Action groupée appliquée",
            case_id=item.case_id,
            user_id=user.id,
        )
    db.commit()
    return {"updated": len(items)}


@router.get("/{exception_id}", response_model=schemas.OperationalExceptionOut)
def get_exception(
    exception_id: str,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    return _out(
        db,
        tenant_item(db, models.OperationalException, exception_id, user),
    )


@router.post("/{exception_id}/lock", response_model=schemas.OperationalExceptionOut)
def lock_exception(
    exception_id: str,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    if (
        item.locked_by
        and item.locked_by != user.id
        and item.locked_at
        and item.locked_at > utcnow() - timedelta(minutes=30)
    ):
        error(
            "exception_locked",
            "Cette exception est déjà en cours de traitement.",
            409,
            {"locked_by": item.locked_by, "locked_at": item.locked_at.isoformat()},
        )
    item.locked_by = user.id
    item.locked_at = utcnow()
    audit(
        db,
        user.organization_id,
        "exception_locked",
        "operational_exception",
        item.id,
        "Exception verrouillée",
        case_id=item.case_id,
        user_id=user.id,
    )
    db.commit()
    return _out(db, item)


@router.post("/{exception_id}/unlock", response_model=schemas.OperationalExceptionOut)
def unlock_exception(
    exception_id: str,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    if item.locked_by not in {None, user.id} and user.role != "admin":
        error("exception_locked", "Seul le propriétaire du verrou peut le libérer.", 409)
    item.locked_by = None
    item.locked_at = None
    db.commit()
    return _out(db, item)


@router.patch("/{exception_id}/assign", response_model=schemas.OperationalExceptionOut)
def assign_exception(
    exception_id: str,
    body: schemas.ExceptionAssignIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    if body.user_id:
        assignee = tenant_item(db, models.User, body.user_id, user)
        if not assignee.is_active:
            error("inactive_assignee", "Cet utilisateur est désactivé.")
    item.assigned_to = body.user_id
    audit(
        db,
        user.organization_id,
        "exception_assigned",
        "operational_exception",
        item.id,
        "Assignation de l’exception modifiée",
        case_id=item.case_id,
        user_id=user.id,
        after={"assigned_to": body.user_id},
    )
    db.commit()
    return _out(db, item)


@router.patch("/{exception_id}/priority", response_model=schemas.OperationalExceptionOut)
def prioritize_exception(
    exception_id: str,
    body: schemas.ExceptionPriorityIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    item.priority = body.priority
    db.commit()
    return _out(db, item)


@router.post("/{exception_id}/comments", response_model=schemas.ExceptionCommentOut)
def comment_exception(
    exception_id: str,
    body: schemas.ExceptionCommentIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> models.ExceptionComment:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    comment = models.ExceptionComment(
        exception_id=item.id,
        organization_id=user.organization_id,
        user_id=user.id,
        comment=body.comment,
    )
    db.add(comment)
    db.flush()
    audit(
        db,
        user.organization_id,
        "exception_commented",
        "operational_exception",
        item.id,
        "Commentaire ajouté",
        case_id=item.case_id,
        user_id=user.id,
    )
    db.commit()
    return comment


def _resolve(
    db: Session,
    item: models.OperationalException,
    user: models.User,
    resolution: str,
    recalculate: bool,
) -> None:
    item.status = "resolved"
    item.resolution = resolution
    item.resolved_by = user.id
    item.resolved_at = utcnow()
    item.locked_by = None
    item.locked_at = None
    if recalculate and item.case_id:
        case = db.get(models.Case, item.case_id)
        if case and case.organization_id == user.organization_id:
            validate_case(db, case)


@router.post("/{exception_id}/resolve", response_model=schemas.OperationalExceptionOut)
def resolve_exception(
    exception_id: str,
    body: schemas.ExceptionResolutionIn,
    user: models.User = Depends(allow("admin", "operator", "reviewer")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    if item.locked_by not in {None, user.id} and user.role != "admin":
        error("exception_locked", "Cette exception est verrouillée par un autre utilisateur.", 409)
    _resolve(db, item, user, body.resolution, body.recalculate)
    audit(
        db,
        user.organization_id,
        "exception_resolved",
        "operational_exception",
        item.id,
        "Exception résolue et dossier recalculé",
        case_id=item.case_id,
        user_id=user.id,
        after={"resolution": body.resolution, "recalculated": body.recalculate},
    )
    db.commit()
    return _out(db, item)
