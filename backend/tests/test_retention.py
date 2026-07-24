from datetime import timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models, retention
from app.database import Base, utcnow


def test_retention_redacts_content_but_preserves_traceability(monkeypatch):
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    deleted = []
    monkeypatch.setattr(retention, "delete", lambda key: deleted.append(key))
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="retention")
        db.add(org)
        db.flush()
        db.add(models.OrganizationSettings(organization_id=org.id, retention_days=30))
        case_type = models.CaseType(organization_id=org.id, name="Type")
        db.add(case_type)
        db.flush()
        mailbox = models.Mailbox(
            organization_id=org.id,
            name="Box",
            email_address="box@example.com",
            host="imap",
            username="box",
            encrypted_password="x",
        )
        db.add(mailbox)
        db.flush()
        case = models.Case(
            organization_id=org.id,
            case_type_id=case_type.id,
            mailbox_id=mailbox.id,
            external_reference="RET-1",
            title="Old",
            sender_email="old@example.com",
        )
        db.add(case)
        db.flush()
        old = utcnow() - timedelta(days=31)
        message = models.EmailMessage(
            case_id=case.id,
            mailbox_id=mailbox.id,
            provider_message_id="old",
            sender="old@example.com",
            recipients=[],
            subject="old",
            body_text="secret",
            direction="inbound",
            created_at=old,
        )
        db.add(message)
        db.flush()
        attachment = models.Attachment(
            email_message_id=message.id,
            case_id=case.id,
            filename="old.pdf",
            mime_type="application/pdf",
            size=1,
            storage_key="old-key",
            sha256="a" * 64,
            extraction_status="completed",
            created_at=old,
        )
        db.add(attachment)
        db.commit()
        result = retention.apply_retention(db, utcnow())
        assert result["emails_redacted"] == 1 and result["attachments_deleted"] == 1
        assert (
            message.body_text.startswith("[contenu supprimé")
            and attachment.storage_key == ""
            and deleted == ["old-key"]
        )
        assert db.query(models.AuditEvent).filter_by(event_type="retention_applied").count() == 1
