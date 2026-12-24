"""A first e-mail that has nothing to do with the case type opens no case to follow.

Somebody who writes "I like pancakes" to the purchasing mailbox used to get a request for
an IBAN and a company registration, and a case waiting for them for ever. When the first
e-mail of a conversation holds too few of the expected fields, the message is kept, counted
and filed as off topic instead: no documents are asked for, nothing waits. A person can say
it is a real request after all.

The correspondent is told once what to send to open a case, and only when that cannot start
a conversation between two robots.
"""

import hashlib
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import models
from .database import utcnow

STATUS = "off_topic"
DEFAULT_THRESHOLD = 40.0
ONE_NOTICE_EVERY = timedelta(hours=24)
NOTICE_SENT = "off_topic_notice_sent"
# Never written to: they answer by themselves, or nobody reads them.
ROBOTS = ("no-reply", "noreply", "no_reply", "donotreply", "do-not-reply")
NOBODY = ("mailer-daemon", "postmaster", "bounce", "bounces")
ROBOT_PRECEDENCE = {"bulk", "junk", "list", "auto_reply", "auto-reply"}
# Whatever the senders: a robot that answers from a new address each time, or somebody who
# forges a thousand senders, gets the mailbox to write this many notices an hour at most.
NOTICES_PER_MAILBOX_PER_HOUR = 20


def threshold_of(case_type: models.CaseType | None) -> float:
    """Share of the expected fields, in percent, under which a first e-mail is off topic.
    Zero turns the judgement off."""
    rules = (case_type.decision_rules or {}) if case_type else {}
    value = rules.get("off_topic_threshold", DEFAULT_THRESHOLD)
    return float(value) if isinstance(value, (int, float)) else DEFAULT_THRESHOLD


def replies(case_type: models.CaseType | None) -> bool:
    rules = (case_type.decision_rules or {}) if case_type else {}
    return rules.get("off_topic_reply", True) is not False


def expected_fields(db: Session, case: models.Case) -> list[models.FieldDefinition]:
    """What the case type asks for: its required fields, or every field when none is."""
    fields = list(
        db.scalars(
            select(models.FieldDefinition).where(
                models.FieldDefinition.case_type_id == case.case_type_id,
                models.FieldDefinition.is_active.is_(True),
            )
        )
    )
    return [field for field in fields if field.required] or fields


def share_found(db: Session, case: models.Case) -> float:
    """Percentage of the expected fields found in the case; 100 when nothing is expected."""
    expected = expected_fields(db, case)
    if not expected:
        return 100.0
    found = {
        value.field_definition_id
        for value in db.scalars(
            select(models.ExtractedFieldValue).where(models.ExtractedFieldValue.case_id == case.id)
        )
        if value.display_value
    }
    return 100 * sum(1 for field in expected if field.id in found) / len(expected)


def received(db: Session, case: models.Case) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(models.EmailMessage)
            .where(
                models.EmailMessage.case_id == case.id,
                models.EmailMessage.direction == "inbound",
            )
        )
        or 0
    )


def judge(db: Session, case: models.Case) -> bool:
    """Say whether the case is off topic, and remember it.

    Only the first e-mail of a conversation is judged. From the second one on, the case
    is treated like any other: whoever answered the notice with their documents is never
    turned away twice. A case that already wrote to its sender is not judged either (it
    was opened before this rule, or a person took it up), nor one a person said is real.
    """
    if case.relevance == "confirmed":
        return False
    if received(db, case) != 1:
        if case.relevance == STATUS:
            case.relevance = None
        return False
    if case.relevance != STATUS and (case.auto_reply_count or wrote(db, case)):
        return False
    limit = threshold_of(db.get(models.CaseType, case.case_type_id))
    if limit <= 0 or share_found(db, case) >= limit:
        case.relevance = None
        return False
    case.relevance = STATUS
    return True


def wrote(db: Session, case: models.Case) -> bool:
    return bool(
        db.scalar(
            select(models.EmailMessage.id)
            .where(
                models.EmailMessage.case_id == case.id,
                models.EmailMessage.direction == "outbound",
            )
            .limit(1)
        )
    )


def automatic(headers: dict, sender: str, mailbox: models.Mailbox) -> bool:
    """Whether the message was written by a machine, or comes from an address nobody reads."""
    named = {str(key).lower(): str(value) for key, value in (headers or {}).items()}
    local = sender.lower().split("@")[0]
    return (
        named.get("auto-submitted", "no").strip().lower() != "no"
        or named.get("precedence", "").strip().lower() in ROBOT_PRECEDENCE
        or "list-id" in named
        or "list-unsubscribe" in named
        or "x-autoreply" in named
        or "x-autorespond" in named
        or "x-auto-response-suppress" in named
        or named.get("return-path", "").strip() == "<>"
        or local.startswith(ROBOTS)
        or local in NOBODY
        or local.startswith(("mailer-daemon", "bounce"))
        or sender.lower() == mailbox.email_address.lower()
    )


def told_recently(db: Session, case: models.Case) -> bool:
    """Whether this sender already got the notice from this mailbox in the last 24 hours."""
    return bool(
        db.scalar(
            select(models.AuditEvent.id)
            .join(models.Case, models.Case.id == models.AuditEvent.case_id)
            .where(
                models.AuditEvent.organization_id == case.organization_id,
                models.AuditEvent.event_type == NOTICE_SENT,
                models.AuditEvent.created_at > utcnow() - ONE_NOTICE_EVERY,
                models.Case.mailbox_id == case.mailbox_id,
                func.lower(models.Case.sender_email) == case.sender_email.lower(),
            )
            .limit(1)
        )
    )


def mailbox_spent(db: Session, case: models.Case) -> bool:
    """Whether the mailbox already wrote its notices of the hour."""
    sent = db.scalar(
        select(func.count())
        .select_from(models.AuditEvent)
        .join(models.Case, models.Case.id == models.AuditEvent.case_id)
        .where(
            models.AuditEvent.organization_id == case.organization_id,
            models.AuditEvent.event_type == NOTICE_SENT,
            models.AuditEvent.created_at > utcnow() - timedelta(hours=1),
            models.Case.mailbox_id == case.mailbox_id,
        )
    )
    return int(sent or 0) >= NOTICES_PER_MAILBOX_PER_HOUR


def notice_key(case: models.Case) -> str:
    """One notice per sender, mailbox and day at the very most: two workers that judge two
    messages of the same sender at the same instant cannot both write."""
    day = utcnow().date().isoformat()
    return hashlib.sha256(
        f"off_topic|{case.mailbox_id}|{case.sender_email.lower()}|{day}".encode()
    ).hexdigest()


def key_to_write(db: Session, case: models.Case) -> str:
    """The key of the day, or a second one when the notice written under it never left:
    a refused sending does not keep the sender untold until tomorrow. One more try a day."""
    key = notice_key(case)
    failed = db.scalar(
        select(models.EmailMessage.id).where(
            models.EmailMessage.idempotency_key == key,
            models.EmailMessage.send_status == "failed",
        )
    )
    return hashlib.sha256(f"{key}|again".encode()).hexdigest() if failed else key


def tell(db: Session, mailbox: models.Mailbox, case: models.Case, resumed: bool = False) -> dict:
    """Tell the correspondent their message opened no case, and what to send to open one.

    Skipped when the case type says so, when the sender was told in the last 24 hours, when
    the mailbox wrote too many of these in the hour, and for any message a machine wrote. The limits of every automatic reply still hold: they
    are checked where the message is sent.
    """
    from .mail import send_missing_information

    if not replies(db.get(models.CaseType, case.case_type_id)):
        return {"_status": "skipped", "reason": "Réponse type désactivée pour ce type de dossier"}
    latest = db.scalar(
        select(models.EmailMessage)
        .where(models.EmailMessage.case_id == case.id, models.EmailMessage.direction == "inbound")
        .order_by(models.EmailMessage.received_at.desc())
    )
    if latest is None or automatic(latest.raw_headers or {}, latest.sender, mailbox):
        return {"_status": "skipped", "reason": "Message automatique : aucune réponse"}
    if told_recently(db, case):
        return {"_status": "skipped", "reason": "Expéditeur déjà prévenu depuis moins de 24 h"}
    if mailbox_spent(db, case):
        return {"_status": "skipped", "reason": "Trop de messages hors sujet dans l’heure"}
    expected = [field.label for field in expected_fields(db, case)]
    try:
        return send_missing_information(
            db,
            mailbox,
            case,
            expected,
            notification_type=STATUS,
            resumed=resumed,
            key=key_to_write(db, case),
        )
    except IntegrityError:
        # Another worker wrote the same notice at the same instant.
        db.rollback()
        return {"_status": "skipped", "reason": "Expéditeur déjà prévenu depuis moins de 24 h"}
