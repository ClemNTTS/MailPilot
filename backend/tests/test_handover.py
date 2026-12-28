"""Five e-mails without a person: the case is handed over and MailPilot stops writing."""
# ruff: noqa: F811

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import handover, models, pipeline
from app.database import utcnow
from app.services import audit
from test_off_topic import Outbox, db, message_from, outbox, treat  # noqa: F401


def reviews(db: Session, case: models.Case) -> list[models.HumanReview]:
    return list(db.scalars(select(models.HumanReview).where(models.HumanReview.case_id == case.id)))


def conversation(db: Session, mails: int) -> models.Case:
    """A relevant but incomplete request, and the mails that followed it."""
    case = message_from(db, found=2)
    for _ in range(mails - 1):
        message_from(db, case=case)
    db.add(models.OrganizationSettings(organization_id="org", max_auto_replies_per_case=20))
    db.commit()
    return case


def test_the_fifth_mail_asks_for_a_decision_and_sends_nothing(db: Session, outbox: Outbox) -> None:
    case = conversation(db, 4)
    answer = treat(db, case)
    # Four mails: the reminder leaves as before.
    assert case.status == "incomplete" and answer["status"] == "sent"
    assert reviews(db, case) == []

    message_from(db, case=case)
    answer = treat(db, case)
    assert case.status == "human_review"
    assert answer["_status"] == "skipped" and len(outbox.sent) == 1
    (review,) = reviews(db, case)
    assert review.status == "open" and "Cinq e-mails" in review.reason

    # A sixth changes nothing: still one request, still no reply.
    message_from(db, case=case)
    treat(db, case)
    assert len(reviews(db, case)) == 1 and len(outbox.sent) == 1


def person(db: Session, service: bool = False) -> models.User:
    user = models.User(
        organization_id="org",
        email=f"{'robot' if service else 'rev'}@martin.example",
        full_name="Rémi",
        password_hash="x",
        role="reviewer",
        is_service=service,
    )
    db.add(user)
    db.flush()
    return user


def acts(db: Session, case: models.Case, user: models.User, event: str) -> None:
    audit(db, "org", event, "case", case.id, "…", case_id=case.id, user_id=user.id)
    db.commit()
    for written in db.scalars(select(models.AuditEvent)):
        written.created_at = utcnow() + timedelta(minutes=1)
    db.commit()


def test_a_decision_starts_the_count_again_and_takes_the_request_back(
    db: Session, outbox: Outbox
) -> None:
    case = conversation(db, 5)
    treat(db, case)
    assert case.status == "human_review" and outbox.sent == []
    # Opening the case or taking the review is not a decision; neither is what a
    # connector writes with its API key.
    acts(db, case, person(db), "review_claimed")
    acts(db, case, person(db, service=True), "manual_correction")
    assert handover.due(db, case)

    # They correct a value instead of approving: that was the reading.
    acts(db, case, db.scalars(select(models.User)).first(), "manual_correction")
    assert handover.received_since_a_person(db, case) == 0
    answer = treat(db, case)
    assert case.status == "incomplete" and answer["status"] == "sent"
    (review,) = reviews(db, case)
    assert (review.status, review.decision) == ("resolved", "withdrawn")
    handed = db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "case_handed_over")
    ).all()
    assert len(handed) == 1


def test_a_case_that_is_over_is_not_reopened_but_gets_no_reply(db: Session, outbox: Outbox) -> None:
    case = message_from(db, found=5)
    for _ in range(4):
        message_from(db, case=case)
    db.commit()
    answer = treat(db, case)
    assert case.status == "complete" and reviews(db, case) == []
    assert answer["_status"] == "skipped" and outbox.sent == []


def test_a_request_already_open_keeps_its_own_reason(db: Session, outbox: Outbox) -> None:
    case = conversation(db, 5)
    db.add(models.HumanReview(case_id=case.id, reason="Une valeur est à vérifier."))
    db.commit()
    treat(db, case)
    # Read again, the hand-over is written once in the journal, not at each pass.
    message_from(db, case=case)
    treat(db, case)
    (review,) = reviews(db, case)
    assert case.status == "human_review" and review.reason == "Une valeur est à vérifier."
    handed = db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "case_handed_over")
    ).all()
    assert len(handed) == 1


def test_a_request_somebody_took_is_taken_back_too(db: Session, outbox: Outbox) -> None:
    case = conversation(db, 5)
    treat(db, case)
    reader = person(db)
    (review,) = reviews(db, case)
    review.locked_by = reader.id
    review.status = "in_progress"
    acts(db, case, reader, "manual_correction")
    treat(db, case)
    assert (review.status, review.decision) == ("resolved", "withdrawn")


def test_a_blocked_case_stays_blocked(db: Session, outbox: Outbox) -> None:
    case = conversation(db, 5)
    db.add(
        models.ValidationResult(
            case_id=case.id,
            validation_type="security",
            rule_key="antivirus",
            result="blocked",
            severity="critical",
            title="Pièce infectée",
            explanation="…",
            evidence={},
        )
    )
    db.commit()
    pipeline._decision(db, case, {})
    assert case.status == "blocked"
    assert pipeline._automatic_response(db, case, {})["_status"] == "skipped"
    assert outbox.sent == []


def journal(db: Session, review: models.HumanReview) -> list[tuple[str, str]]:
    """What the journal says of this review: event and sentence, in order."""
    db.flush()
    events = db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.entity_type == "review",
            models.AuditEvent.entity_id == review.id,
        )
        .order_by(models.AuditEvent.created_at, models.AuditEvent.id)
    )
    return [(event.event_type, event.message) for event in events]


def test_the_request_and_its_withdrawal_are_written_on_the_request(
    db: Session, outbox: Outbox
) -> None:
    case = conversation(db, 5)
    treat(db, case)
    (review,) = reviews(db, case)
    assert journal(db, review) == [("review_created", f"Décision demandée. {handover.REASON}")]

    # A sixth mail asks nothing more, and writes nothing more.
    message_from(db, case=case)
    treat(db, case)
    assert len(journal(db, review)) == 1

    acts(db, case, person(db), "manual_correction")
    treat(db, case)
    # `acts` moves every event already written one minute ahead: the order is not judged.
    assert sorted(journal(db, review)) == [
        ("review_created", f"Décision demandée. {handover.REASON}"),
        ("review_withdrawn", f"Décision retirée. {handover.SETTLED}"),
    ]
