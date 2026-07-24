from email import message_from_string
from types import SimpleNamespace

from app import models
from app.mail import (
    _automatic,
    _header,
    _html,
    _smtp_login,
    auto_reply_key,
    render_response_template,
)


def mailbox(address: str = "dossiers@example.com") -> SimpleNamespace:
    return SimpleNamespace(email_address=address)


def test_auto_reply_key_is_order_independent_and_deduplicated() -> None:
    assert auto_reply_key("case-1", ["RIB", "Adresse", "RIB"]) == auto_reply_key(
        "case-1", ["adresse", "rib"]
    )
    assert auto_reply_key("case-1", ["RIB"], "warning") != auto_reply_key(
        "case-1", ["RIB"], "incomplete"
    )


def test_response_templates_replace_only_supported_business_variables() -> None:
    case = models.Case(
        organization_id="org",
        case_type_id="type",
        external_reference="SUP-2026-000042",
        title="Onboarding Nova",
        sender_email="nova@example.com",
    )
    subject, body = render_response_template(
        {
            "subject": "[{{reference}}] {{case_title}}",
            "body": "Pièces : {{missing_fields}}{{comment}} — {{sender_email}}",
        },
        case,
        ["RIB", "Attestation"],
        "Document lisible requis",
    )
    assert subject == "[SUP-2026-000042] Onboarding Nova"
    assert "Attestation, RIB" in body
    assert "Document lisible requis" in body
    assert body.endswith("nova@example.com")


def test_automatic_messages_are_detected_from_standard_headers() -> None:
    assert _automatic(
        message_from_string("From: service@example.com\nAuto-Submitted: auto-replied\n"), mailbox()
    )
    assert _automatic(message_from_string("From: list@example.com\nPrecedence: bulk\n"), mailbox())
    assert _automatic(message_from_string("From: noreply@example.com\n"), mailbox())
    assert _automatic(message_from_string("From: dossiers@example.com\n"), mailbox())
    assert not _automatic(message_from_string("From: fournisseur@example.com\n"), mailbox())


def test_mime_encoded_subject_is_decoded() -> None:
    assert _header("=?UTF-8?Q?Demande_d=27arr=C3=AAt?=") == "Demande d'arrêt"


def test_html_body_is_preserved_separately_from_plain_text() -> None:
    message = message_from_string(
        "Content-Type: multipart/alternative; boundary=mailpilot\n\n"
        "--mailpilot\nContent-Type: text/plain; charset=utf-8\n\nBonjour\n"
        "--mailpilot\nContent-Type: text/html; charset=utf-8\n\n"
        "<p>Bonjour <strong>MailPilot</strong></p>\n"
        "--mailpilot--\n"
    )

    assert _html(message) == "<p>Bonjour <strong>MailPilot</strong></p>"


def test_plain_smtp_for_mailpit_skips_tls_and_authentication(monkeypatch) -> None:
    events: list[str] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: int) -> None:
            events.append(f"connect:{host}:{port}:{timeout}")

        def ehlo(self) -> None:
            events.append("ehlo")

        def starttls(self, **kwargs) -> None:
            events.append("starttls")

        def login(self, username: str, password: str) -> None:
            events.append("login")

    monkeypatch.setattr("app.mail.smtplib.SMTP", FakeSMTP)
    client = _smtp_login("mailpit", 1025, "unused", "unused", "plain")
    assert isinstance(client, FakeSMTP)
    assert events == ["connect:mailpit:1025:15", "ehlo"]


def test_starttls_smtp_authenticates_after_tls(monkeypatch) -> None:
    events: list[str] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: int) -> None:
            events.append("connect")

        def ehlo(self) -> None:
            events.append("ehlo")

        def starttls(self, **kwargs) -> None:
            events.append("starttls")

        def login(self, username: str, password: str) -> None:
            events.append(f"login:{username}")

    monkeypatch.setattr("app.mail.smtplib.SMTP", FakeSMTP)
    _smtp_login("smtp.example.com", 587, "mailbox@example.com", "secret", "starttls")
    assert events == ["connect", "ehlo", "starttls", "ehlo", "login:mailbox@example.com"]
