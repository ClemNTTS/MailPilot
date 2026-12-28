from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, routing, schemas
from ..api.dependencies import require, error, tenant_item
from ..database import get_db
from ..demo import keep_examples_apart
from ..mail import ingest_raw_message
from ..permissions import can
from ..services import audit, create_reference, find_case_for_email, validate_case
from ..workers import run_pipeline
from . import responses


def examples_are_loaded_by_an_administrator(mailbox: models.Mailbox, user: models.User) -> None:
    """What enters the examples' inbox is read by fixed rules when there is no AI engine:
    only who loads the examples puts a message there, not whoever may import one."""
    if mailbox.is_example and not can(user, "settings.manage"):
        error("unauthorized_action", "Permission insuffisante", 403)


router = APIRouter(prefix="/api/v1/emails", tags=["emails"])


@router.post("/ingest", response_model=responses.EmailIngestedOut)
def ingest_email(
    body: schemas.EmailIn,
    user: models.User = Depends(require("emails.import")),
    db: Session = Depends(get_db),
):
    mailbox = tenant_item(db, models.Mailbox, body.mailbox_id, user)
    examples_are_loaded_by_an_administrator(mailbox, user)
    duplicate = db.scalar(
        select(models.EmailMessage).where(
            models.EmailMessage.mailbox_id == mailbox.id,
            models.EmailMessage.provider_message_id == body.provider_message_id,
        )
    )
    if duplicate:
        error("email_already_processed", "Message déjà traité", 409)
    case = find_case_for_email(
        db,
        user.organization_id,
        body.provider_thread_id,
        body.in_reply_to,
        body.references_header,
        str(body.sender),
        body.subject,
    )
    case = keep_examples_apart(db, case, mailbox)
    if not case:
        if not mailbox.case_type_id:
            error(
                "mailbox_configuration_invalid",
                "Aucun type de dossier associé",
            )
        case = models.Case(
            organization_id=user.organization_id,
            case_type_id=mailbox.case_type_id,
            mailbox_id=mailbox.id,
            external_reference=create_reference(db, user.organization_id),
            title=body.subject,
            sender_email=str(body.sender),
            email_thread_identifier=body.provider_thread_id,
            # Several case types on this mailbox: the first one stands in until the AI
            # engine, or a person, has chosen.
            type_choice=routing.TO_CHOOSE if routing.several(db, mailbox) else None,
        )
        db.add(case)
        db.flush()
        audit(
            db,
            user.organization_id,
            "case_created",
            "case",
            case.id,
            "Dossier créé depuis un e-mail",
            case_id=case.id,
            user_id=user.id,
        )
    message = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        **body.model_dump(exclude={"mailbox_id"}),
        direction="inbound",
    )
    db.add(message)
    db.flush()
    missing = validate_case(db, case)
    audit(
        db,
        user.organization_id,
        "email_received",
        "email",
        message.id,
        "E-mail entrant rattaché",
        case_id=case.id,
        user_id=user.id,
    )
    db.commit()
    return {
        "case_id": case.id,
        "reference": case.external_reference,
        "missing_fields": missing,
    }


@router.post(
    "/import", response_model=responses.EmailImportedOut, response_model_exclude_unset=True
)
async def import_email_file(
    request: Request,
    mailbox_id: str = Form(...),
    file: UploadFile = File(...),
    user: models.User = Depends(require("emails.import")),
    db: Session = Depends(get_db),
):
    """Import an RFC 822 file through the production ingestion path."""
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    examples_are_loaded_by_an_administrator(mailbox, user)
    raw = await file.read()
    if len(raw) > 25 * 1024 * 1024:
        error("email_too_large", "L’e-mail dépasse la limite de 25 Mo", 413)
    if not raw or b"\n" not in raw:
        error("invalid_email_file", "Le fichier EML est vide ou invalide")
    try:
        case, created = ingest_raw_message(db, mailbox, raw)
        if not case:
            error(
                "mailbox_configuration_invalid",
                "Aucun type de dossier n’est associé à cette boîte",
            )
        audit(
            db,
            user.organization_id,
            "email_file_imported",
            "case",
            case.id,
            "E-mail EML importé manuellement",
            case_id=case.id,
            user_id=user.id,
            after={"filename": file.filename, "created": created},
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise
    if created:
        from ..pipeline import create_execution

        execution = create_execution(
            db,
            case,
            trigger="email_import",
            requested_by=user.id,
            correlation_id=getattr(request.state, "correlation_id", None),
        )
        task = run_pipeline.delay(case.id, execution.id)
        return {
            "status": "queued",
            "case_id": case.id,
            "reference": case.external_reference,
            "task_id": task.id,
            "execution_id": execution.id,
        }
    return {
        "status": "duplicate",
        "case_id": case.id,
        "reference": case.external_reference,
    }
