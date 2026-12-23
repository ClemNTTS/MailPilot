from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, error, tenant_item
from ..database import get_db, settings, utcnow
from ..services import audit
from ..visitor import visitor_address
from .service import (
    InvalidPortalLink,
    create_link,
    public_context,
    resolve_link,
    submit,
)

router = APIRouter(tags=["portal"])


def link_out(link: models.PublicPortalLink) -> dict:
    return {
        "id": link.id,
        "case_id": link.case_id,
        "recipient_email": link.recipient_email,
        "allowed_field_keys": link.allowed_field_keys,
        "requested_documents": link.requested_documents,
        "expires_at": link.expires_at,
        "max_uses": link.max_uses,
        "use_count": link.use_count,
        "status": link.status,
        "revoked_at": link.revoked_at,
        "created_at": link.created_at,
    }


@router.get(
    "/api/v1/cases/{case_id}/portal-links",
    response_model=list[schemas.PublicPortalLinkOut],
)
def list_links(
    case_id: str,
    user: models.User = Depends(require("cases.contact")),
    db: Session = Depends(get_db),
) -> list[dict]:
    case = tenant_item(db, models.Case, case_id, user)
    return [
        link_out(item)
        for item in db.scalars(
            select(models.PublicPortalLink)
            .where(
                models.PublicPortalLink.case_id == case.id,
                models.PublicPortalLink.organization_id == user.organization_id,
            )
            .order_by(models.PublicPortalLink.created_at.desc())
        ).all()
    ]


@router.post(
    "/api/v1/cases/{case_id}/portal-links",
    response_model=schemas.PublicPortalLinkCreated,
)
def create(
    case_id: str,
    body: schemas.PublicPortalLinkIn,
    user: models.User = Depends(require("cases.contact")),
    db: Session = Depends(get_db),
) -> dict:
    case = tenant_item(db, models.Case, case_id, user)
    try:
        link, token = create_link(
            db,
            case,
            user,
            str(body.recipient_email),
            body.allowed_field_keys,
            body.requested_documents,
            body.expires_in_hours,
            body.max_uses,
        )
    except ValueError as exc:
        error("portal_link_invalid", str(exc), 422)
    public_url = f"{settings.frontend_origin}/portal/{token}"
    from ..workers import send_portal_invitation

    send_portal_invitation.delay(link.id, public_url)
    return {
        **link_out(link),
        "public_url": public_url,
    }


@router.delete("/api/v1/portal-links/{link_id}", status_code=204)
def revoke_link(
    link_id: str,
    user: models.User = Depends(require("cases.contact")),
    db: Session = Depends(get_db),
) -> None:
    link = tenant_item(db, models.PublicPortalLink, link_id, user)
    link.status = "revoked"
    link.revoked_at = utcnow()
    audit(
        db,
        user.organization_id,
        "public_portal_link_revoked",
        "public_portal_link",
        link.id,
        "Lien public révoqué",
        case_id=link.case_id,
        user_id=user.id,
    )
    db.commit()


@router.get("/api/v1/public/portal/{token}", response_model=schemas.PublicPortalContext)
def open_portal(token: str, db: Session = Depends(get_db)) -> dict:
    try:
        return public_context(db, resolve_link(db, token))
    except InvalidPortalLink:
        # A uniform successful envelope avoids exposing token existence through
        # status-code differences and keeps the public page free of console noise.
        return {"available": False}


@router.post(
    "/api/v1/public/portal/{token}/submit",
    response_model=schemas.PublicPortalConfirmation,
)
def submit_portal(
    token: str,
    body: schemas.PublicPortalSubmissionIn,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    try:
        link = resolve_link(db, token, lock=True)
        submission = submit(
            db,
            link,
            body.fields,
            [attachment.model_dump() for attachment in body.attachments],
            visitor_address(request),
            request.headers.get("user-agent"),
        )
    except InvalidPortalLink:
        db.rollback()
        error(
            "portal_link_unavailable",
            "Ce lien est invalide, expiré, révoqué ou déjà utilisé.",
            404,
        )
    except ValueError as exc:
        db.rollback()
        error("portal_submission_invalid", str(exc), 422)
    from ..workers import run_pipeline, send_portal_confirmation

    case = db.get(models.Case, link.case_id)
    if not case:
        error("portal_case_missing", "Le dossier associé est introuvable.", 409)
    from ..pipeline import create_execution

    # Created here: a task given back by a dead worker carries on with this execution.
    execution = create_execution(db, case)
    db.commit()
    run_pipeline.delay(case.id, execution.id)
    send_portal_confirmation.delay(submission.id)
    return {
        "submission_id": submission.id,
        "reference": case.external_reference,
        "message": "Merci. Vos informations ont été reçues et seront vérifiées.",
    }
