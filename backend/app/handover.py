"""A conversation that goes on without anybody looking at it is handed to a person.

Five e-mails received and no decision taken: either the correspondent does not understand
what is asked, or two machines are answering each other. The case goes to « À traiter »
and MailPilot stops writing; a person reads the conversation and decides. Their decision
starts the count again.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models
from .database import utcnow
from .services import audit

MAILS_WITHOUT_A_PERSON = 5
REASON = (
    "Cinq e-mails reçus sans intervention : relisez la conversation avant toute nouvelle réponse."
)
# What counts as a person acting on the case: a decision, a corrected value, an answer.
# Opening the case, or taking a review for oneself, decides nothing.
DECISIONS = (
    "case_approved",
    "case_rejected",
    "human_decision",
    "manual_correction",
    "information_request_queued",
    "warning_sent",
    "case_requalified",
    "case_type_changed",
    "public_portal_link_created",
)
SETTLED = "Une personne est intervenue sur le dossier."
# Nothing is asked of anybody on these: they are not reopened by one more e-mail.
OVER = {"blocked", "off_topic", "ready", "complete", "completed", "approved", "rejected"}


def received_since_a_person(db: Session, case: models.Case) -> int:
    """E-mails received on the case since a person last decided something about it.

    A connector that writes with an API key is not a person.
    """
    last = db.scalar(
        select(func.max(models.AuditEvent.created_at))
        .join(models.User, models.User.id == models.AuditEvent.user_id)
        .where(
            models.AuditEvent.case_id == case.id,
            models.AuditEvent.event_type.in_(DECISIONS),
            models.User.is_service.is_(False),
        )
    )
    counted = (
        select(func.count())
        .select_from(models.EmailMessage)
        .where(
            models.EmailMessage.case_id == case.id,
            models.EmailMessage.direction == "inbound",
        )
    )
    if last is not None:
        # Compared on the day MailPilot took the message in: the date a sender writes in
        # its own header is not to be trusted.
        counted = counted.where(models.EmailMessage.created_at > last)
    return int(db.scalar(counted) or 0)


def due(db: Session, case: models.Case) -> bool:
    return received_since_a_person(db, case) >= MAILS_WITHOUT_A_PERSON


def _request(db: Session, case: models.Case) -> models.HumanReview | None:
    return db.scalar(
        select(models.HumanReview).where(
            models.HumanReview.case_id == case.id,
            models.HumanReview.status.in_(["open", "in_progress"]),
            models.HumanReview.reason == REASON,
        )
    )


def settle(db: Session, case: models.Case) -> bool:
    """Hand the case to a person when it is due, and take the request back once a person
    has decided something. Returns whether the case now waits for that reading.

    A case that is over is left as it is: a fifth « merci » does not reopen it. MailPilot
    writes nothing more on it all the same (see the automatic reply).
    """
    asked = _request(db, case)
    if not due(db, case):
        if asked is not None:
            # They answered or corrected a value instead of approving: that was the reading,
            # whether or not somebody had taken the request.
            asked.status = "resolved"
            asked.decision = "withdrawn"
            asked.comment = SETTLED
            asked.resolved_at = utcnow()
        return False
    if case.status in OVER:
        return False
    case.status = "human_review"
    if asked is None:
        other = db.scalar(
            select(models.HumanReview).where(
                models.HumanReview.case_id == case.id,
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
        )
        # A request already open for another reason is the same reading: not doubled, and
        # its own reason is left as other parts of the application read it.
        if other is None:
            db.add(models.HumanReview(case_id=case.id, reason=REASON, priority="normal"))
        elif db.scalar(
            select(models.AuditEvent.id).where(
                models.AuditEvent.case_id == case.id,
                models.AuditEvent.event_type == "case_handed_over",
                models.AuditEvent.created_at >= other.created_at,
            )
        ):
            # Said once in the journal for that reading, not at each new e-mail.
            return True
        audit(
            db,
            case.organization_id,
            "case_handed_over",
            "case",
            case.id,
            REASON,
            case_id=case.id,
        )
    return True
