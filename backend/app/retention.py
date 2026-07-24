from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .services import audit
from .storage import delete


def apply_retention(db: Session, now: datetime) -> dict[str, int]:
    totals = {
        "organizations": 0,
        "emails_redacted": 0,
        "attachments_deleted": 0,
        "documents_deleted": 0,
    }
    settings_rows = db.scalars(select(models.OrganizationSettings)).all()
    for org_settings in settings_rows:
        cutoff = now - timedelta(days=org_settings.retention_days)
        totals["organizations"] += 1
        changed = 0
        case_ids = select(models.Case.id).where(
            models.Case.organization_id == org_settings.organization_id
        )
        emails = db.scalars(
            select(models.EmailMessage).where(
                models.EmailMessage.case_id.in_(case_ids),
                models.EmailMessage.created_at < cutoff,
                models.EmailMessage.body_text
                != "[contenu supprimé selon la politique de rétention]",
            )
        ).all()
        for message in emails:
            message.body_text = "[contenu supprimé selon la politique de rétention]"
            message.raw_headers = {}
            totals["emails_redacted"] += 1
            changed += 1
        attachments = db.scalars(
            select(models.Attachment).where(
                models.Attachment.case_id.in_(case_ids),
                models.Attachment.created_at < cutoff,
                models.Attachment.storage_key != "",
            )
        ).all()
        for attachment in attachments:
            delete(attachment.storage_key)
            attachment.storage_key = ""
            attachment.extracted_text = None
            attachment.extraction_status = "retention_deleted"
            metadata = dict(attachment.metadata_ or {})
            metadata["retention_deleted_at"] = now.isoformat()
            attachment.metadata_ = metadata
            totals["attachments_deleted"] += 1
            changed += 1
        documents = db.scalars(
            select(models.GeneratedDocument).where(
                models.GeneratedDocument.case_id.in_(case_ids),
                models.GeneratedDocument.created_at < cutoff,
                models.GeneratedDocument.storage_key != "",
            )
        ).all()
        for document in documents:
            delete(document.storage_key)
            document.storage_key = ""
            document.generation_status = "retention_deleted"
            errors = dict(document.errors or {})
            errors["retention_deleted_at"] = now.isoformat()
            document.errors = errors
            totals["documents_deleted"] += 1
            changed += 1
        if changed:
            audit(
                db,
                org_settings.organization_id,
                "retention_applied",
                "organization",
                org_settings.organization_id,
                "Politique de rétention appliquée",
                after={"cutoff": cutoff.isoformat(), "items": changed},
            )
    db.commit()
    return totals
