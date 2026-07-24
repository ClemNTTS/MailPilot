import base64
from contextlib import contextmanager
from datetime import timedelta

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from cryptography.fernet import Fernet

from app import models
from app.database import Base, settings, utcnow
from app.mail import send_portal_notification
from app.security import cipher
from app.portal.service import (
    InvalidPortalLink,
    create_link,
    public_context,
    resolve_link,
    submit,
)


def fixtures(
    db: Session, slug: str = "portal-org"
) -> tuple[models.Organization, models.User, models.Case, models.FieldDefinition]:
    organization = models.Organization(name="Portal Org", slug=slug)
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"{slug}@example.test",
        full_name="Admin",
        password_hash="unused",
        role="admin",
    )
    case_type = models.CaseType(
        organization_id=organization.id,
        family_id=f"{slug}-family",
        name="Fournisseur",
        description="Test",
    )
    db.add_all([user, case_type])
    db.flush()
    field = models.FieldDefinition(
        case_type_id=case_type.id,
        key="company_name",
        label="Raison sociale",
        description="Nom légal",
        field_type="text",
        required=True,
    )
    case = models.Case(
        organization_id=organization.id,
        case_type_id=case_type.id,
        external_reference=f"SUP-{slug}",
        title="Dossier externe",
        sender_email="supplier@example.test",
    )
    db.add_all([field, case])
    db.commit()
    return organization, user, case, field


def test_public_link_is_hashed_scoped_expiring_and_single_use(monkeypatch) -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    monkeypatch.setattr("app.portal.service.put", lambda *args: None)
    with Session(engine) as db:
        organization, user, case, _ = fixtures(db)
        link, token = create_link(
            db,
            case,
            user,
            "supplier@example.test",
            ["company_name"],
            ["RIB"],
            24,
            1,
        )
        assert token not in link.token_hash
        assert resolve_link(db, token).organization_id == organization.id
        tampered = token[:-1] + ("0" if token[-1] != "0" else "1")
        try:
            resolve_link(db, tampered)
        except InvalidPortalLink:
            pass
        else:
            raise AssertionError("Tampered portal signature was accepted")
        context = public_context(db, link)
        assert context["fields"][0]["key"] == "company_name"
        assert context["requested_documents"] == ["RIB"]

        submission = submit(
            db,
            resolve_link(db, token, lock=True),
            {"company_name": "Exemple SAS"},
            [
                {
                    "filename": "rib.pdf",
                    "mime_type": "application/pdf",
                    "content_base64": base64.b64encode(
                        b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"
                    ).decode(),
                }
            ],
            "127.0.0.1",
            "pytest",
        )
        assert submission.organization_id == organization.id
        assert link.status == "consumed"
        value = db.scalar(select(models.ExtractedFieldValue))
        assert value and value.display_value == "Exemple SAS"
        assert value.source_type == "external_portal"
        attachment = db.scalar(select(models.Attachment))
        assert attachment and attachment.metadata_["source"] == "external_portal"
        try:
            resolve_link(db, token)
        except InvalidPortalLink:
            pass
        else:
            raise AssertionError("Consumed portal link remained usable")


def test_expired_revoked_and_cross_tenant_links_are_rejected() -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        _, user, case, _ = fixtures(db, "portal-a")
        _, other_user, _, _ = fixtures(db, "portal-b")
        try:
            create_link(
                db,
                case,
                other_user,
                "supplier@example.test",
                ["company_name"],
                [],
                24,
                1,
            )
        except ValueError as exc:
            assert "organisation" in str(exc)
        else:
            raise AssertionError("Cross-tenant portal link was created")

        link, token = create_link(
            db,
            case,
            user,
            "supplier@example.test",
            ["company_name"],
            [],
            24,
            2,
        )
        link.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
        try:
            resolve_link(db, token)
        except InvalidPortalLink:
            pass
        else:
            raise AssertionError("Expired link remained usable")

        link.expires_at = utcnow() + timedelta(hours=1)
        link.status = "revoked"
        link.revoked_at = utcnow()
        db.commit()
        try:
            resolve_link(db, token)
        except InvalidPortalLink:
            pass
        else:
            raise AssertionError("Revoked link remained usable")


def test_portal_confirmation_email_is_idempotent_and_redacted(monkeypatch) -> None:
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())

    @contextmanager
    def fake_smtp(*args, **kwargs):
        del args, kwargs

        class Client:
            def send_message(self, message) -> None:
                assert "Informations reçues" in str(message["Subject"])

        yield Client()

    monkeypatch.setattr("app.mail._smtp_login", fake_smtp)
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        organization, _, case, _ = fixtures(db, "portal-email")
        mailbox = models.Mailbox(
            organization_id=organization.id,
            name="Notifications",
            email_address="mailpilot@example.test",
            provider="custom",
            host="imap.example.test",
            port=993,
            smtp_host="smtp.example.test",
            smtp_port=465,
            username="mailpilot@example.test",
            encrypted_password=cipher().encrypt(b"secret").decode(),
        )
        db.add(mailbox)
        db.flush()
        case.mailbox_id = mailbox.id
        db.commit()
        first = send_portal_notification(
            db,
            mailbox,
            case,
            "supplier@example.test",
            f"[{case.external_reference}] Informations reçues",
            "Message avec lien ou détail sensible",
            "portal-confirmation:test",
            "public_portal_confirmation_sent",
        )
        second = send_portal_notification(
            db,
            mailbox,
            case,
            "supplier@example.test",
            "duplicate",
            "duplicate",
            "portal-confirmation:test",
            "public_portal_confirmation_sent",
        )
        assert first["status"] == "sent"
        assert second["status"] == "skipped"
        outbound = db.scalar(
            select(models.EmailMessage).where(
                models.EmailMessage.idempotency_key == "portal-confirmation:test"
            )
        )
        assert outbound
        assert outbound.body_text == "Notification du portail externe (contenu sensible masqué)."
