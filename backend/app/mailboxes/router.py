from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, routing, schemas
from ..api.dependencies import require, error, paginate, tenant_item
from ..database import get_db
from ..demo import is_reserved_name, keep_the_examples_inbox_as_it_is
from ..mail import diagnose_connections
from ..security import cipher
from ..services import audit
from ..workers import sync_one_mailbox
from ..oauth.credentials import configured_providers
from .providers import detect_provider, list_provider_presets, mx_hosts

router = APIRouter(prefix="/api/v1/mailboxes", tags=["mailboxes"])


@router.get("/providers", response_model=list[schemas.MailProviderPreset])
def list_mail_providers(
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> list[dict]:
    return list_provider_presets(configured_providers(db, user.organization_id))


@router.get("/providers/detect", response_model=schemas.MailProviderDetection)
def detect_mail_provider(
    email: str | None = None,
    domain: str | None = None,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    # The assistant sends the domain alone: the address itself has no place in a URL.
    return detect_provider(
        domain or email or "",
        mx_lookup=mx_hosts,
        ready=configured_providers(db, user.organization_id),
    )


@router.get("", response_model=schemas.MailboxPage)
def list_mailboxes(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    statement = (
        select(models.Mailbox)
        .where(models.Mailbox.organization_id == user.organization_id)
        .order_by(models.Mailbox.created_at.desc())
    )
    return paginate(db, statement, page, page_size)


@router.get("/ignored", response_model=list[schemas.IgnoredEmailOut])
def list_ignored_emails(
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> list[dict]:
    """E-mails set aside without a case: the operator must be able to check that no real
    request was dropped."""
    names = {
        mailbox.id: mailbox.name
        for mailbox in db.scalars(
            select(models.Mailbox).where(models.Mailbox.organization_id == user.organization_id)
        )
    }
    events = db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.organization_id == user.organization_id,
            models.AuditEvent.event_type == "email_ignored",
        )
        .order_by(models.AuditEvent.created_at.desc())
        .limit(50)
    ).all()
    return [
        {
            "id": event.id,
            "mailbox_id": event.entity_id,
            "mailbox_name": names.get(event.entity_id, "Boîte supprimée"),
            "reason": str((event.new_value or {}).get("reason", "")),
            "subject": str((event.new_value or {}).get("subject", "")),
            "sender": (event.new_value or {}).get("sender"),
            "received_at": event.created_at,
        }
        for event in events
    ]


def refuse_reserved_name(name: str | None) -> None:
    """The examples' inbox is made by the application: nobody else takes its name."""
    if name is not None and is_reserved_name(name):
        error(
            "mailbox_name_reserved",
            "Ce nom est réservé à la boîte des exemples.",
            422,
        )


@router.post("", response_model=schemas.MailboxOut)
def create_mailbox(
    body: schemas.MailboxIn,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> schemas.MailboxOut:
    refuse_reserved_name(body.name)
    oauth_capable = body.provider in {
        "gmail",
        "google_workspace",
        "outlook",
        "microsoft365",
    }
    if (
        body.provider != "mailpit"
        and not body.password
        and not (oauth_capable and body.auth_mode == "oauth")
    ):
        error(
            "mailbox_password_required",
            "Un mot de passe ou mot de passe d’application est requis",
            422,
        )
    try:
        encrypted = cipher().encrypt((body.password or "").encode()).decode()
    except RuntimeError:
        error("configuration_error", "FERNET_KEY doit être configurée", 503)
    data = body.model_dump(exclude={"password"})
    data["additional_case_type_ids"] = routing.validated(
        db, user.organization_id, body.case_type_id, body.additional_case_type_ids
    )
    item = models.Mailbox(
        organization_id=user.organization_id,
        encrypted_password=encrypted,
        **data,
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "mailbox_created",
        "mailbox",
        item.id,
        "Boîte créée",
        user_id=user.id,
    )
    db.commit()
    return schemas.MailboxOut.model_validate(item)


@router.get("/{mailbox_id}", response_model=schemas.MailboxOut)
def get_mailbox(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> models.Mailbox:
    return tenant_item(db, models.Mailbox, mailbox_id, user)


@router.patch("/{mailbox_id}", response_model=schemas.MailboxOut)
def update_mailbox(
    mailbox_id: str,
    body: schemas.MailboxUpdate,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> models.Mailbox:
    item = tenant_item(db, models.Mailbox, mailbox_id, user)
    keep_the_examples_inbox_as_it_is(item)
    changes = body.model_dump(exclude_unset=True)
    refuse_reserved_name(changes.get("name"))
    if "password" in changes:
        item.encrypted_password = cipher().encrypt(changes.pop("password").encode()).decode()
    for key, value in changes.items():
        setattr(item, key, value)
    if {"case_type_id", "additional_case_type_ids"} & set(changes):
        item.additional_case_type_ids = routing.validated(
            db, user.organization_id, item.case_type_id, item.additional_case_type_ids or []
        )
    item.status = "pending"
    audit(
        db,
        user.organization_id,
        "mailbox_updated",
        "mailbox",
        item.id,
        "Boîte mise à jour",
        user_id=user.id,
    )
    db.commit()
    return item


class ConnectionCheckOut(BaseModel):
    service: str
    ok: bool
    message: str
    suggestion: str | None = None  # only on a failed check


class MailboxTestOut(BaseModel):
    ok: bool
    message: str
    checks: list[ConnectionCheckOut]


class MailboxSyncOut(BaseModel):
    task_id: str
    status: str


# exclude_unset: a check that passed has no « suggestion » key, and keeps none.
@router.post("/{mailbox_id}/test", response_model=MailboxTestOut, response_model_exclude_unset=True)
def test_mailbox(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.Mailbox, mailbox_id, user)
    if item.auth_mode == "oauth":
        from ..oauth.providers import provider_of
        from ..oauth.service import access_token

        try:
            token, connection = access_token(db, item.id)
            check = provider_of(db, connection).diagnose(token)
            result = {
                "ok": bool(check["ok"]),
                "message": "Connexion OAuth et permissions validées.",
                "checks": [
                    {
                        "service": "OAuth",
                        "ok": bool(check["ok"]),
                        "message": "Lecture et envoi autorisés.",
                    }
                ],
            }
        except Exception:
            result = {
                "ok": False,
                "message": "Connexion OAuth expirée. Reconnectez la boîte.",
                "checks": [
                    {
                        "service": "OAuth",
                        "ok": False,
                        "message": "Jeton ou permissions invalides.",
                        "suggestion": "Lancez une reconnexion OAuth.",
                    }
                ],
            }
    else:
        result = diagnose_connections(
            item.host,
            item.port,
            item.smtp_host,
            item.smtp_port,
            item.username,
            cipher().decrypt(item.encrypted_password.encode()).decode(),
            item.use_tls,
            item.smtp_security,
            item.provider,
        )
    item.status = "connected" if result["ok"] else "failed"
    audit(
        db,
        user.organization_id,
        "mailbox_tested",
        "mailbox",
        item.id,
        str(result["message"]),
        user_id=user.id,
    )
    db.commit()
    return result


@router.post("/{mailbox_id}/sync", response_model=MailboxSyncOut)
def sync_mailbox_now(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    item = tenant_item(db, models.Mailbox, mailbox_id, user)
    keep_the_examples_inbox_as_it_is(item)
    if item.status not in {"connected", "connected_simulated"}:
        error(
            "mailbox_not_connected",
            "Terminez le diagnostic ou l’autorisation OAuth avant de synchroniser.",
            409,
        )
    task = sync_one_mailbox.delay(item.id)
    audit(
        db,
        user.organization_id,
        "mailbox_sync_requested",
        "mailbox",
        item.id,
        "Synchronisation demandée",
        user_id=user.id,
    )
    db.commit()
    return {"task_id": task.id, "status": "queued"}
