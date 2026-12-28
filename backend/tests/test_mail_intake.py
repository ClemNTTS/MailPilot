"""What an incoming message may do: open a case, join one, or be set aside."""

from datetime import datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import mail, models
from app.mail import first_sync_criteria, ingest_raw_message, received_before
from app.services import find_case_for_email


@pytest.fixture
def db(monkeypatch, database_engine):
    monkeypatch.setattr(mail, "put", lambda *args, **kwargs: None)
    with Session(database_engine) as session:
        yield session


def setup(db: Session, case_type: bool = True) -> models.Mailbox:
    organization = models.Organization(name="Org", slug="intake")
    db.add(organization)
    db.flush()
    kind = models.CaseType(
        organization_id=organization.id, family_id="family", name="Test", description="Test"
    )
    db.add(kind)
    db.flush()
    mailbox = models.Mailbox(
        organization_id=organization.id,
        name="Facturation",
        email_address="facturation@cabinet.example",
        host="imap.example",
        username="facturation@cabinet.example",
        encrypted_password="x",
        case_type_id=kind.id if case_type else None,
    )
    db.add(mailbox)
    db.flush()
    return mailbox


def raw(headers: dict[str, str], body: str = "Bonjour", attachment: bool = False) -> bytes:
    lines = [f"{name}: {value}" for name, value in headers.items()]
    if not attachment:
        return ("\r\n".join(lines) + f"\r\n\r\n{body}").encode()
    lines.append('Content-Type: multipart/mixed; boundary="b"')
    parts = (
        f"--b\r\nContent-Type: text/plain\r\n\r\n{body}\r\n"
        '--b\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename="rib.txt"'
        "\r\n\r\nIBAN FR76\r\n--b--\r\n"
    )
    return ("\r\n".join(lines) + "\r\n\r\n" + parts).encode()


def cases(db: Session) -> list[models.Case]:
    return list(db.scalars(select(models.Case)))


def test_a_supplier_message_opens_a_case(db) -> None:
    mailbox = setup(db)
    case, created = ingest_raw_message(
        db, mailbox, raw({"From": "lea@fournisseur.example", "Subject": "Nouveau fournisseur"})
    )
    assert created and case and len(cases(db)) == 1


@pytest.mark.parametrize(
    ("headers", "reason"),
    [
        ({"From": "no-reply@accounts.google.com", "Subject": "Alerte de sécurité"}, "notification"),
        (
            {"From": "liste@lettre.example", "Precedence": "bulk", "Subject": "Promo"},
            "notification",
        ),
        (
            {
                "From": "lea@fournisseur.example",
                "Auto-Submitted": "auto-replied",
                "Subject": "Absente",
            },
            "automatic_reply",
        ),
        ({"From": "facturation@cabinet.example", "Subject": "Copie"}, "own_message"),
        ({"From": "mailer-daemon@googlemail.com", "Subject": "Delivery failure"}, "bounce"),
    ],
)
def test_automatic_messages_open_no_case(db, headers, reason) -> None:
    mailbox = setup(db)
    case, created = ingest_raw_message(db, mailbox, raw(headers))
    assert (case, created) == (None, False)
    assert cases(db) == []
    event = db.scalar(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "email_ignored")
    )
    assert event is not None and event.new_value["reason"] == reason


def test_an_automatic_sender_with_a_document_is_kept(db) -> None:
    # Invoices are often sent by an accounting tool from a no-reply address.
    mailbox = setup(db)
    case, created = ingest_raw_message(
        db,
        mailbox,
        raw({"From": "noreply@logiciel-compta.example", "Subject": "Facture"}, attachment=True),
    )
    assert created and case is not None


def test_a_bounce_marks_our_message_undelivered_without_touching_the_case(db) -> None:
    mailbox = setup(db)
    case, _ = ingest_raw_message(
        db, mailbox, raw({"From": "lea@fournisseur.example", "Subject": "Dossier"})
    )
    assert case is not None
    sent = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        provider_message_id="<relance@cabinet.example>",
        internet_message_id="<relance@cabinet.example>",
        sender=mailbox.email_address,
        recipients=["lea@fournisseur.example"],
        subject="[X] Informations complémentaires requises",
        body_text="…",
        direction="outbound",
        send_status="sent",
    )
    db.add(sent)
    db.flush()
    before = db.scalars(select(models.EmailMessage)).all()

    result = ingest_raw_message(
        db,
        mailbox,
        raw(
            {
                "From": "mailer-daemon@googlemail.com",
                "Subject": "Delivery Status Notification (Failure)",
                "In-Reply-To": "<relance@cabinet.example>",
                "References": "<demo@mailpilot.local> <relance@cabinet.example>",
                "X-Failed-Recipients": "lea@fournisseur.example",
            }
        ),
    )
    # Not a reply: nothing joins the case, so nothing re-analyses it…
    assert result == (None, False)
    assert len(db.scalars(select(models.EmailMessage)).all()) == len(before)
    # …but the operator learns that the correspondent never got the message.
    assert sent.send_status == "failed"
    assert "lea@fournisseur.example" in sent.send_error


def test_a_bounce_about_an_unknown_message_changes_nothing(db) -> None:
    # An old bounce found in a mailbox, quoting identifiers this installation reuses.
    mailbox = setup(db)
    case, _ = ingest_raw_message(
        db,
        mailbox,
        raw(
            {
                "From": "lea@fournisseur.example",
                "Subject": "Dossier",
                "Message-ID": "<demo-nova-rib@mailpilot.local>",
            }
        ),
    )
    ingest_raw_message(
        db,
        mailbox,
        raw(
            {
                "From": "mailer-daemon@googlemail.com",
                "Subject": "Delivery Status Notification (Failure)",
                "Content-Type": 'multipart/report; report-type=delivery-status; boundary="x"',
                "References": "<demo-nova-rib@mailpilot.local> <ancien@gmail.com>",
            }
        ),
    )
    assert case is not None and len(cases(db)) == 1
    assert len(db.scalars(select(models.EmailMessage)).all()) == 1


def test_a_reference_alone_does_not_let_a_stranger_into_a_case(db) -> None:
    mailbox = setup(db)
    case, _ = ingest_raw_message(
        db, mailbox, raw({"From": "lea@fournisseur.example", "Subject": "Dossier"})
    )
    assert case is not None
    subject = f"[{case.external_reference}] voici le RIB"

    def owner(sender: str) -> models.Case | None:
        return find_case_for_email(db, mailbox.organization_id, None, None, None, sender, subject)

    assert owner("lea@fournisseur.example") is case
    assert owner("comptabilite@fournisseur.example") is case  # a colleague, same company
    assert owner("inconnu@ailleurs.example") is None

    case.sender_email = "lea@gmail.com"
    assert owner("lea@gmail.com") is case
    assert owner("quelquun@gmail.com") is None  # a shared domain is not a company


def test_the_first_reading_starts_when_the_mailbox_was_connected() -> None:
    assert first_sync_criteria(datetime(2026, 12, 19, 21, 52)) == "SINCE 18-Dec-2026"
    assert first_sync_criteria(datetime(2027, 1, 1, 0, 5)) == "SINCE 31-Dec-2026"

    moment = datetime(2026, 12, 19, 21, 52).timestamp()
    old = [(b'12 (UID 12 INTERNALDATE "23-Jul-2026 07:05:42 +0000" RFC822 {10}', b"x"), b")"]
    new = [(b'36 (UID 36 INTERNALDATE "19-Dec-2026 22:26:54 +0000" RFC822 {10}', b"x"), b")"]
    assert received_before(old, moment) is True
    assert received_before(new, moment) is False
    assert received_before([(b"36 (RFC822 {10}", b"x")], moment) is False


def test_a_mailbox_without_a_case_type_is_not_read(db, monkeypatch) -> None:
    mailbox = setup(db, case_type=False)
    db.commit()

    def refuse(*args, **kwargs):
        raise AssertionError("the mailbox must not be opened")

    monkeypatch.setattr(mail, "SessionLocal", lambda: db)
    monkeypatch.setattr(mail.imaplib, "IMAP4_SSL", refuse)
    monkeypatch.setattr(db, "close", lambda: None)
    assert mail.sync_mailbox(mailbox.id) == 0
    # Nothing was skipped: the messages wait until a type is chosen.
    assert mailbox.last_uid_processed in (None, 0)
    assert "Aucun type de dossier" in mailbox.last_sync_error


def test_a_subject_typed_in_raw_accents_is_kept(db) -> None:
    # Old software writes « é » as one byte in the header, with no encoding declared.
    mailbox = setup(db)
    letter = (
        b"From: lea@fournisseur.example\r\nSubject: Cr\xe9ation de compte\r\n"
        b"X-Note: re\xe7u\r\n\r\nBonjour"
    )
    case, created = ingest_raw_message(db, mailbox, letter)
    db.commit()
    assert created and case is not None
    kept = db.scalars(select(models.EmailMessage)).one()
    assert kept.subject.startswith("Cr") and kept.subject.endswith("ation de compte")
    assert all(isinstance(value, str) for value in kept.raw_headers.values())
