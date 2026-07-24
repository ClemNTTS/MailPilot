from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.database import Base, settings, utcnow
from app.oauth.providers import DeterministicProvider
from app.oauth.service import (
    access_token,
    consume_state,
    create_authorization,
    revoke,
    store_connection,
)


def fixtures(db: Session) -> tuple[models.Organization, models.User, models.Mailbox]:
    organization = models.Organization(name="OAuth Org", slug="oauth-org")
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email="oauth@example.test",
        full_name="OAuth Admin",
        password_hash="unused",
        role="admin",
    )
    mailbox = models.Mailbox(
        organization_id=organization.id,
        name="OAuth",
        email_address="oauth@example.test",
        provider="gmail",
        host="imap.gmail.com",
        port=993,
        smtp_host="smtp.gmail.com",
        smtp_port=465,
        username="",
        encrypted_password="",
        auth_mode="oauth",
    )
    db.add_all([user, mailbox])
    db.commit()
    return organization, user, mailbox


def test_state_is_expiring_single_use_and_tokens_are_encrypted(monkeypatch) -> None:
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        organization, user, mailbox = fixtures(db)
        _, state, _ = create_authorization(db, mailbox, user, "gmail")
        state_row = consume_state(db, state)
        provider = DeterministicProvider("gmail")
        bundle = provider.exchange("proof")
        connection = store_connection(db, state_row, bundle)

        assert connection.organization_id == organization.id
        assert "access-proof" not in connection.encrypted_access_token
        assert "refresh-proof" not in (connection.encrypted_refresh_token or "")
        assert mailbox.auth_mode == "oauth"

        try:
            consume_state(db, state)
        except ValueError as exc:
            assert "déjà utilisé" in str(exc)
        else:
            raise AssertionError("OAuth state was reusable")


def test_rotation_and_revocation_are_audited(monkeypatch) -> None:
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        _, user, mailbox = fixtures(db)
        _, state, _ = create_authorization(db, mailbox, user, "microsoft")
        state_row = consume_state(db, state)
        provider = DeterministicProvider("microsoft")
        connection = store_connection(db, state_row, provider.exchange("first"))
        previous_version = connection.token_version
        connection.token_expires_at = utcnow()
        db.commit()

        token, rotated = access_token(db, mailbox.id, provider_override=provider)
        assert token.startswith("rotated-")
        assert rotated.token_version == previous_version + 1

        revoke(db, rotated, user, provider_override=provider)
        assert rotated.status == "revoked"
        assert rotated.encrypted_refresh_token is None
        assert mailbox.auth_mode == "password"
        events = db.scalars(
            select(models.AuditEvent).where(
                models.AuditEvent.organization_id == user.organization_id
            )
        ).all()
        assert {"oauth_connected", "oauth_revoked"}.issubset(
            {event.event_type for event in events}
        )


def test_deterministic_provider_never_requires_external_credentials() -> None:
    for provider_id in ("gmail", "microsoft"):
        provider = DeterministicProvider(provider_id)
        assert provider.configured
        assert provider.diagnose("token")["ok"]
        assert provider.messages("token", None, 10) == []
