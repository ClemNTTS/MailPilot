"""A first e-mail that has nothing to do with the case type opens no case to follow."""

from datetime import timedelta
from email.message import EmailMessage as Letter

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app import mail, models, off_topic, pipeline
from app.case_search import FINISHED_STATUSES
from app.database import utcnow

FIELDS = ("Raison sociale", "SIRET", "IBAN", "Adresse", "Contact")


class Outbox:
    """Stands for the mailbox's SMTP server: keeps what would have left."""

    def __init__(self) -> None:
        self.sent: list[Letter] = []

    def __enter__(self) -> "Outbox":
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def send_message(self, message: Letter) -> None:
        self.sent.append(message)


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Outbox:
    box = Outbox()
    monkeypatch.setattr(mail, "_smtp_login", lambda *_, **__: box)
    return box


@pytest.fixture
def db(database_engine, monkeypatch: pytest.MonkeyPatch) -> Session:
    key = Fernet(Fernet.generate_key())
    monkeypatch.setattr(mail, "cipher", lambda: key)
    session = sessionmaker(database_engine, expire_on_commit=False)()
    session.add(models.Organization(id="org", name="Cabinet Martin", slug="martin"))
    session.flush()
    session.add(models.CaseType(id="type", organization_id="org", name="Fournisseur"))
    session.flush()
    for position, label in enumerate(FIELDS):
        session.add(
            models.FieldDefinition(
                id=f"field-{position}",
                case_type_id="type",
                key=f"field_{position}",
                label=label,
                description=label,
                field_type="text",
                required=True,
                order_index=position,
            )
        )
    session.add(
        models.Mailbox(
            id="box",
            organization_id="org",
            name="Achats",
            email_address="achats@martin.example",
            host="imap.example",
            username="achats",
            encrypted_password=key.encrypt(b"secret").decode(),
            auto_reply_enabled=True,
        )
    )
    session.commit()
    return session


def message_from(
    db: Session,
    sender: str = "paul@client.example",
    found: int = 0,
    headers: dict | None = None,
    case: models.Case | None = None,
) -> models.Case:
    """An e-mail as the earlier steps leave it: read, with ``found`` fields extracted."""
    number = len(db.scalars(select(models.EmailMessage)).all()) + 1
    if case is None:
        case = models.Case(
            organization_id="org",
            case_type_id="type",
            mailbox_id="box",
            external_reference=f"DOS-{number}",
            title="J’aime les crêpes",
            sender_email=sender,
        )
        db.add(case)
        db.flush()
    db.add(
        models.EmailMessage(
            case_id=case.id,
            mailbox_id="box",
            provider_message_id=f"<{number}@client.example>",
            internet_message_id=f"<{number}@client.example>",
            sender=sender,
            recipients=["achats@martin.example"],
            subject="J’aime les crêpes",
            body_text="J’aime les crêpes.",
            direction="inbound",
            raw_headers=headers or {"From": sender},
            received_at=utcnow() + timedelta(seconds=number),
        )
    )
    for position in range(found):
        db.add(
            models.ExtractedFieldValue(
                case_id=case.id,
                field_definition_id=f"field-{position}",
                display_value="trouvé",
                confidence=0.99,
                source_type="email",
                extraction_method="test",
            )
        )
    db.commit()
    return case


def treat(db: Session, case: models.Case) -> dict:
    """The three steps that settle a case and answer its sender."""
    pipeline._completeness(db, case, {})
    pipeline._decision(db, case, {})
    answer = pipeline._automatic_response(db, case, {})
    db.commit()
    return answer


def test_an_unrelated_first_mail_opens_no_case_and_gets_the_standard_answer(
    db: Session, outbox: Outbox
) -> None:
    case = message_from(db)
    answer = treat(db, case)

    # Kept and counted, filed off topic: nothing waits, no documents are asked for.
    assert (case.status, case.relevance) == ("off_topic", "off_topic")
    assert case.status in FINISHED_STATUSES
    assert answer["status"] == "sent" and len(outbox.sent) == 1
    letter = outbox.sent[0]
    assert letter["To"] == "paul@client.example"
    assert letter["Auto-Submitted"] == "auto-generated"
    text = letter.get_content()
    assert "n’a pas été traité" in text and "Pour ouvrir un dossier, répondez" in text
    assert all(label in text for label in FIELDS)
    assert "Informations complémentaires requises" not in letter["Subject"]


def test_a_second_message_from_the_same_sender_gets_no_second_answer(
    db: Session, outbox: Outbox
) -> None:
    treat(db, message_from(db))
    # Another conversation, the same day: filed the same way, in silence.
    second = message_from(db)
    answer = treat(db, second)
    assert second.status == "off_topic"
    assert answer["_status"] == "skipped" and len(outbox.sent) == 1
    # Somebody else is told; and the first sender again once a day has gone by.
    treat(db, message_from(db, sender="lea@autre.example"))
    assert len(outbox.sent) == 2
    for event in db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == off_topic.NOTICE_SENT)
    ):
        event.created_at = utcnow() - timedelta(hours=25)
    for sent in db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
    ):
        sent.idempotency_key = f"yesterday-{sent.id}"[:64]
    db.commit()
    treat(db, message_from(db))
    assert len(outbox.sent) == 3


@pytest.mark.parametrize(
    ("sender", "headers"),
    [
        ("paul@client.example", {"Auto-Submitted": "auto-replied"}),
        ("paul@client.example", {"Precedence": "bulk"}),
        ("paul@client.example", {"List-Id": "<lettre.client.example>"}),
        ("paul@client.example", {"Precedence": "auto-reply"}),
        ("paul@client.example", {"X-Auto-Response-Suppress": "All"}),
        ("paul@client.example", {"Return-Path": "<>"}),
        ("no-reply@client.example", {}),
        ("MAILER-DAEMON@client.example", {}),
        ("achats@martin.example", {}),
    ],
)
def test_a_machine_is_never_answered(
    db: Session, outbox: Outbox, sender: str, headers: dict
) -> None:
    case = message_from(db, sender=sender, headers=headers)
    answer = treat(db, case)
    assert case.status == "off_topic"
    assert answer["_status"] == "skipped" and outbox.sent == []


def test_an_incomplete_but_relevant_mail_is_treated_as_before(db: Session, outbox: Outbox) -> None:
    # Two fields out of five: 40 %, the threshold. A case that waits for the rest.
    case = message_from(db, found=2)
    answer = treat(db, case)
    assert (case.status, case.relevance) == ("incomplete", None)
    assert answer["status"] == "sent"
    assert "Informations complémentaires requises" in outbox.sent[0]["Subject"]
    # One field only would have been off topic.
    other = message_from(db, sender="lea@autre.example", found=1)
    treat(db, other)
    assert other.status == "off_topic"


def test_the_threshold_the_answer_and_its_text_are_set_per_case_type(
    db: Session, outbox: Outbox
) -> None:
    case_type = db.get(models.CaseType, "type")
    case_type.decision_rules = {"off_topic_threshold": 0}
    db.commit()
    kept = message_from(db)
    treat(db, kept)
    assert kept.status == "incomplete"

    case_type.decision_rules = {"off_topic_threshold": 60, "off_topic_reply": False}
    db.commit()
    quiet = message_from(db, sender="lea@autre.example", found=2)
    answer = treat(db, quiet)
    assert quiet.status == "off_topic"
    assert answer["_status"] == "skipped" and len(outbox.sent) == 1

    case_type.decision_rules = {}
    case_type.response_templates = {
        "off_topic": {"subject": "Mauvaise adresse", "body": "Écrivez avec : {{missing_fields}}."}
    }
    db.commit()
    treat(db, message_from(db, sender="marc@tiers.example"))
    assert outbox.sent[-1]["Subject"] == "Mauvaise adresse"
    assert "Écrivez avec : " in outbox.sent[-1].get_content()


def test_only_the_first_mail_of_a_conversation_is_judged(db: Session, outbox: Outbox) -> None:
    case = message_from(db)
    treat(db, case)
    # They answer the notice, still short of what is asked: a case like any other now,
    # never turned away twice.
    message_from(db, case=case)
    treat(db, case)
    assert (case.status, case.relevance) == ("incomplete", None)
    assert "Informations complémentaires requises" in outbox.sent[-1]["Subject"]


def test_a_case_that_waits_for_a_person_is_not_turned_away(db: Session, outbox: Outbox) -> None:
    # An unreadable scan holds no field either: a person looks at it.
    case = message_from(db)
    db.add(
        models.ValidationResult(
            case_id=case.id,
            validation_type="document",
            rule_key="document_text_unreadable",
            result="human_review",
            severity="warning",
            title="Pièce illisible",
            explanation="Le texte de la pièce n’a pas pu être lu.",
            evidence={},
        )
    )
    db.commit()
    pipeline._decision(db, case, {})
    assert (case.status, case.relevance) == ("human_review", None)


def test_a_case_opened_before_the_rule_is_left_alone(db: Session, outbox: Outbox) -> None:
    # One e-mail, nothing found, and a reminder already sent: taken up again by hand, it
    # stays the case it was.
    case = message_from(db)
    case.auto_reply_count = 1
    db.commit()
    pipeline._completeness(db, case, {})
    pipeline._decision(db, case, {})
    assert (case.status, case.relevance) == ("incomplete", None)


def test_a_mailbox_writes_a_bounded_number_of_notices_an_hour(
    db: Session, outbox: Outbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A robot that answers from a new address each time, or a thousand forged senders.
    monkeypatch.setattr(off_topic, "NOTICES_PER_MAILBOX_PER_HOUR", 2)
    for number in range(4):
        case = message_from(db, sender=f"reply+{number}@tickets.example")
        treat(db, case)
        assert case.status == "off_topic"
    assert len(outbox.sent) == 2


def test_the_limits_of_every_automatic_reply_still_hold(db: Session, outbox: Outbox) -> None:
    db.add(models.OrganizationSettings(organization_id="org", automatic_responses_enabled=False))
    db.commit()
    case = message_from(db)
    treat(db, case)
    assert case.status == "off_topic" and outbox.sent == []


def test_a_person_can_say_the_message_is_a_real_request(db: Session, outbox: Outbox) -> None:
    case = message_from(db)
    treat(db, case)
    case.relevance = "confirmed"
    db.commit()
    treat(db, case)
    # A case like any other from now on: what is missing is asked for.
    assert case.status == "incomplete"
    assert "Informations complémentaires requises" in outbox.sent[-1]["Subject"]


def test_a_notice_that_failed_does_not_silence_the_day(db: Session, outbox: Outbox) -> None:
    treat(db, message_from(db))
    # The server refused the first one: nothing was told.
    for sent in db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
    ):
        sent.send_status = "failed"
    for event in db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == off_topic.NOTICE_SENT)
    ):
        db.delete(event)
    db.commit()
    answer = treat(db, message_from(db))
    assert answer["status"] == "sent" and len(outbox.sent) == 2
    # One more try a day, not one per message.
    for event in db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == off_topic.NOTICE_SENT)
    ):
        db.delete(event)
    for sent in db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
    ):
        sent.send_status = "failed"
    db.commit()
    treat(db, message_from(db))
    assert len(outbox.sent) == 2
