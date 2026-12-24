"""The application writes from its own address: the trial message, and the notices."""

# ruff: noqa: F811  (the `api` fixture is imported, then named as an argument)

import smtplib
import threading
from email.message import EmailMessage

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from test_application_sender import ACCOUNT, SECRET, api  # noqa: F401  (fixture)

from app import models, sender, updates
from app.database import settings


class Outbox:
    """Stands in for the SMTP server: keeps what was sent, or refuses the sign-in."""

    def __init__(self) -> None:
        self.sent: list[EmailMessage] = []
        self.logins: list[tuple[str, int, str, str, str]] = []
        self.failure: Exception | None = None

    def login(self, host: str, port: int, username: str, password: str, security: str):
        if self.failure:
            raise self.failure
        self.logins.append((host, port, username, password, security))
        return self

    def __enter__(self) -> "Outbox":
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def send_message(self, message: EmailMessage) -> None:
        self.sent.append(message)


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Outbox:
    box = Outbox()
    monkeypatch.setattr(sender, "_smtp_login", box.login)
    return box


def test_without_an_address_nothing_is_tried_and_nothing_fails(
    api: TestClient, outbox: Outbox
) -> None:
    refused = api.post("/api/v1/settings/sender/test")
    assert refused.status_code == 409 and refused.json()["code"] == "sender_not_configured"
    with api.factory() as db:  # type: ignore[attr-defined]
        organization = db.scalar(select(models.Organization))
        # Asked to write without an address to write from: says no, raises nothing.
        assert sender.send_application_mail(db, organization.id, ["a@b.example"], "s", "b") is False
    assert outbox.sent == []


def test_the_trial_belongs_to_one_organization_and_to_its_administrators(
    api: TestClient, outbox: Outbox
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    api.signed_in["email"] = "admin@other.example"  # type: ignore[attr-defined]
    assert api.post("/api/v1/settings/sender/test").status_code == 409
    with api.factory() as db:  # type: ignore[attr-defined]
        user = db.scalars(
            select(models.User).where(models.User.email == "admin@other.example")
        ).one()
        user.role = "operator"
        db.commit()
    assert api.post("/api/v1/settings/sender/test").status_code == 403
    assert outbox.sent == []


def test_the_trial_message_goes_out_from_the_application_address(
    api: TestClient, outbox: Outbox
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)

    answer = api.post("/api/v1/settings/sender/test", json={})

    assert answer.json() == {"status": "sent", "recipient": "admin@acme.example"}
    assert SECRET not in answer.text
    assert outbox.logins == [
        ("smtp.cabinet.example", 587, "mailpilot@cabinet.example", SECRET, "starttls")
    ]
    (message,) = outbox.sent
    assert message["From"] == "MailPilot du cabinet <mailpilot@cabinet.example>"
    assert message["To"] == "admin@acme.example"
    # Nobody's absence reply or ticket robot should answer this.
    assert message["Auto-Submitted"] == "auto-generated"
    assert "MailPilot" in message["Subject"]
    # The trial proves the account works: it is not a way to write to somebody else.
    elsewhere = api.post("/api/v1/settings/sender/test", json={"recipient": "dsi@acme.example"})
    assert elsewhere.json()["recipient"] == "admin@acme.example"
    assert outbox.sent[-1]["To"] == "admin@acme.example"


def test_a_failed_trial_says_why_without_the_server_words_or_the_secret(
    api: TestClient, outbox: Outbox
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    outbox.failure = smtplib.SMTPAuthenticationError(535, f"5.7.8 bad {SECRET}".encode())

    answer = api.post("/api/v1/settings/sender/test", json={})

    assert answer.status_code == 502
    assert answer.json()["code"] == "sender_authentication_refused"
    assert answer.json()["message"] == "Identifiant ou mot de passe refusé par le serveur d’envoi."
    assert SECRET not in answer.text and "5.7.8" not in answer.text
    # Journalled: trials repeated against other machines leave a trace.
    with api.factory() as db:  # type: ignore[attr-defined]
        entry = db.scalars(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "sender_test_failed")
        ).one()
    assert SECRET not in str(entry.new_value) and "authentication" in str(entry.new_value)


def test_only_a_trial_that_left_says_the_account_is_verified(
    api: TestClient, outbox: Outbox
) -> None:
    assert api.put("/api/v1/settings/sender", json=ACCOUNT).json()["verified"] is False
    api.post("/api/v1/settings/sender/test")
    assert api.get("/api/v1/settings/sender").json()["verified"] is True
    # Saved again, the account as it stands has not been tried.
    assert api.put("/api/v1/settings/sender", json=ACCOUNT).json()["verified"] is False
    api.post("/api/v1/settings/sender/test")
    outbox.failure = smtplib.SMTPServerDisconnected("gone")
    assert api.post("/api/v1/settings/sender/test").json()["code"] == "sender_unreachable"
    assert api.get("/api/v1/settings/sender").json()["verified"] is False


def test_a_name_pointed_at_the_metadata_range_after_saving_is_refused_when_sending(
    api: TestClient, outbox: Outbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    monkeypatch.setattr(sender, "resolve", lambda name: ["169.254.169.254"])
    answer = api.post("/api/v1/settings/sender/test")
    assert answer.json()["code"] == "sender_host_refused"
    assert outbox.logins == []


def test_a_server_that_never_ends_does_not_hold_the_request(
    api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    release = threading.Event()
    monkeypatch.setattr(sender, "_smtp_login", lambda *_: release.wait(20))
    monkeypatch.setattr(sender, "DEADLINE_SECONDS", 0.2)
    try:
        answer = api.post("/api/v1/settings/sender/test")
    finally:
        release.set()
    assert answer.status_code == 502 and answer.json()["code"] == "sender_timeout"


def test_a_key_that_changed_asks_for_the_password_again_instead_of_failing(
    api: TestClient, outbox: Outbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    assert api.post("/api/v1/settings/sender/test").status_code == 200
    assert outbox.logins[-1][3] == ""


def test_administrators_are_told_of_a_new_version_from_the_application_address(
    api: TestClient, outbox: Outbox
) -> None:
    """With an address of its own the application no longer borrows a mailbox it reads;
    without one, it goes on as before."""
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    borrowed: list[str] = []

    def through_a_mailbox(db, mailbox, recipients, subject, body) -> None:
        borrowed.append(mailbox.email_address)

    release = {"version": "9.9.0", "url": "https://example.invalid/notes"}
    with api.factory() as db:  # type: ignore[attr-defined]
        for organization in db.scalars(select(models.Organization)):
            db.add(
                models.Mailbox(
                    organization_id=organization.id,
                    name="Boîte",
                    email_address=f"boite@{organization.slug}.example",
                    host="imap.example",
                    username="x",
                    encrypted_password="x",
                )
            )
        db.commit()
        results = updates.notify_administrators(db, release, "0.10.0", through_a_mailbox)
    assert {item["organization"]: item["status"] for item in results} == {
        "sender-acme": "sent",
        "sender-other": "sent",
    }
    assert [message["To"] for message in outbox.sent] == ["admin@acme.example"]
    assert borrowed == ["boite@sender-other.example"]

    # Its own address broken, the notice still arrives: through a mailbox, as before.
    outbox.failure = smtplib.SMTPAuthenticationError(535, b"no")
    with api.factory() as db:  # type: ignore[attr-defined]
        db.execute(
            delete(models.AuditEvent).where(models.AuditEvent.event_type == updates.NOTIFIED_EVENT)
        )
        db.commit()
        again = updates.notify_administrators(db, release, "0.10.0", through_a_mailbox)
    assert {item["status"] for item in again} == {"sent"}
    assert "boite@sender-acme.example" in borrowed
