"""A warning is a decision to take, a finished case is never late, evidence reads in French."""

from collections.abc import Iterator
from datetime import timedelta

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.database import Base, utcnow
from app.exceptions.evidence import evidence_lines
from app.exceptions.service import (
    CASE_FINISHED,
    HANDLED_ELSEWHERE,
    SLA_NO_LONGER_LATE,
    WARNING_GONE,
    WARNING_REVIEW_REASON,
    WARNING_WAITS,
    _open_warning_review,
    refresh_organization,
    upsert_exception,
)


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def make_case(
    db: Session, slug: str, *, status: str = "ready", age: timedelta = timedelta(0)
) -> models.Case:
    organization = models.Organization(name=f"Org {slug}", slug=slug)
    db.add(organization)
    db.flush()
    case_type = models.CaseType(
        organization_id=organization.id, family_id=f"family-{slug}", name="Test", description="Test"
    )
    db.add(case_type)
    db.flush()
    case = models.Case(
        organization_id=organization.id,
        case_type_id=case_type.id,
        external_reference=f"MP-{slug}",
        title="Dossier test",
        sender_email="sender@example.com",
        status=status,
        received_at=utcnow() - age,
    )
    db.add(case)
    db.flush()
    return case


def holder(db: Session, case: models.Case) -> models.User:
    """Someone of the case's organization, to hold an incident or a decision."""
    user = models.User(
        organization_id=case.organization_id,
        email="someone@example.com",
        full_name="Someone",
        password_hash="x",
        role="operator",
    )
    db.add(user)
    db.flush()
    return user


def add_validation(
    db: Session,
    case: models.Case,
    result: str = "warning",
    *,
    rule_key: str = "format:iban",
    title: str = "Contrôle IBAN",
) -> models.ValidationResult:
    item = models.ValidationResult(
        case_id=case.id,
        validation_type="format",
        rule_key=rule_key,
        result=result,
        severity="medium",
        title=title,
        explanation="Explication du contrôle.",
    )
    db.add(item)
    db.flush()
    return item


def reviews(db: Session, case: models.Case) -> list[models.HumanReview]:
    return list(db.scalars(select(models.HumanReview).where(models.HumanReview.case_id == case.id)))


def incidents(db: Session, organization_id: str) -> list[models.OperationalException]:
    return list(
        db.scalars(
            select(models.OperationalException).where(
                models.OperationalException.organization_id == organization_id
            )
        )
    )


# --- (d) a warning goes to the decisions -------------------------------------------------


def test_a_warning_on_a_case_without_review_becomes_a_low_priority_decision(db: Session) -> None:
    case = make_case(db, "warning")
    add_validation(db, case)

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []
    (review,) = reviews(db, case)
    assert review.status == "open"
    assert review.priority == "low"
    assert review.reason == WARNING_REVIEW_REASON
    assert review.assigned_to is None
    assert case.status == "ready"
    event = db.scalar(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "review_created")
    )
    assert event.entity_id == review.id
    assert event.case_id == case.id
    assert event.organization_id == case.organization_id


def test_refreshing_again_does_not_open_a_second_decision(db: Session) -> None:
    case = make_case(db, "idempotent")
    add_validation(db, case)
    add_validation(db, case, title="Contrôle SIRET", rule_key="format:siret")

    for _ in range(3):
        refresh_organization(db, case.organization_id)

    assert len(reviews(db, case)) == 1
    assert incidents(db, case.organization_id) == []


def test_an_incident_already_raised_for_a_warning_moves_to_the_decisions(db: Session) -> None:
    case = make_case(db, "migrated")
    validation = add_validation(db, case)
    incident = upsert_exception(
        db,
        organization_id=case.organization_id,
        source_key=f"validation:{validation.id}",
        exception_type="low_confidence",
        cause="Avertissement",
        case_id=case.id,
    )
    incident.locked_by = holder(db, case).id
    db.flush()

    refresh_organization(db, case.organization_id)

    assert incident.status == "resolved"
    assert incident.resolution == HANDLED_ELSEWHERE
    assert incident.locked_by is None
    assert len(reviews(db, case)) == 1


def test_a_decided_warning_does_not_come_back(db: Session) -> None:
    case = make_case(db, "decided")
    add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)
    review.status = "resolved"
    review.decision = "approved"
    review.resolved_at = utcnow() + timedelta(seconds=1)
    case.status = "approved"
    db.flush()

    assert refresh_organization(db, case.organization_id) == 0
    assert len(reviews(db, case)) == 1
    assert incidents(db, case.organization_id) == []


def test_a_warning_settled_by_hand_as_an_incident_is_not_asked_again(db: Session) -> None:
    case = make_case(db, "settled")
    validation = add_validation(db, case)
    user = models.User(
        organization_id=case.organization_id,
        email="op@example.com",
        full_name="Op",
        password_hash="x",
        role="operator",
    )
    db.add(user)
    db.flush()
    incident = upsert_exception(
        db,
        organization_id=case.organization_id,
        source_key=f"validation:{validation.id}",
        exception_type="low_confidence",
        cause="Avertissement",
        case_id=case.id,
    )
    incident.status = "resolved"
    incident.resolution = "Vérifié par téléphone."
    incident.resolved_by = user.id
    db.flush()

    refresh_organization(db, case.organization_id)

    assert reviews(db, case) == []
    assert incident.resolution == "Vérifié par téléphone."
    assert incident.status == "resolved"


@pytest.mark.parametrize("status", ["approved", "rejected", "completed", "closed"])
def test_a_warning_on_a_finished_case_asks_nothing(db: Session, status: str) -> None:
    case = make_case(db, f"finished-{status}", status=status)
    validation = add_validation(db, case)
    incident = upsert_exception(
        db,
        organization_id=case.organization_id,
        source_key=f"validation:{validation.id}",
        exception_type="low_confidence",
        cause="Avertissement",
        case_id=case.id,
    )
    db.flush()

    refresh_organization(db, case.organization_id)

    assert reviews(db, case) == []
    assert incident.status == "resolved"
    assert incident.resolution == CASE_FINISHED
    assert case.status == status


@pytest.mark.parametrize(
    ("other", "priority"), [("human_review", "normal"), ("fail", "normal"), ("blocked", "high")]
)
def test_a_harder_check_on_the_same_case_raises_the_priority_of_the_decision(
    db: Session, other: str, priority: str
) -> None:
    case = make_case(db, "mixed")
    add_validation(db, case)
    add_validation(db, case, other, rule_key="coherence:holder", title="Titulaire")

    refresh_organization(db, case.organization_id)

    (review,) = reviews(db, case)
    assert review.priority == priority
    assert incidents(db, case.organization_id) == []


def test_a_manipulation_attempt_at_warning_level_stays_an_incident(db: Session) -> None:
    case = make_case(db, "injection")
    add_validation(db, case, rule_key="security:prompt_injection", title="Contenu suspect")

    assert refresh_organization(db, case.organization_id) == 1
    assert reviews(db, case) == []
    (incident,) = incidents(db, case.organization_id)
    assert incident.exception_type == "prompt_injection"


def test_missing_information_at_warning_level_opens_no_decision(db: Session) -> None:
    case = make_case(db, "missing", status="incomplete")
    add_validation(db, case, rule_key="required_fields", title="Informations manquantes")

    assert refresh_organization(db, case.organization_id) == 0
    assert reviews(db, case) == []


def test_a_warning_decision_stays_in_its_organization(db: Session) -> None:
    first = make_case(db, "org-a")
    second = make_case(db, "org-b")
    add_validation(db, first)
    add_validation(db, second)

    refresh_organization(db, first.organization_id)

    assert len(reviews(db, first)) == 1
    assert reviews(db, second) == []


WAITING = ["incomplete", "received", "warning_sent", "human_review", "blocked", "processing"]


@pytest.mark.parametrize("status", WAITING)
def test_a_warning_waits_until_the_case_is_ready(db: Session, status: str) -> None:
    case = make_case(db, f"waiting-{status}", status=status)
    validation = add_validation(db, case)
    incident = upsert_exception(
        db,
        organization_id=case.organization_id,
        source_key=f"validation:{validation.id}",
        exception_type="low_confidence",
        cause="Avertissement",
        case_id=case.id,
    )
    db.flush()

    assert refresh_organization(db, case.organization_id) == 0
    assert reviews(db, case) == []
    assert incident.status == "resolved"
    assert incident.resolution == WARNING_WAITS
    assert [item.id for item in incidents(db, case.organization_id)] == [incident.id]

    case.status = "ready"
    db.flush()
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)
    assert review.priority == "low"
    assert case.status == "ready"


def test_a_warning_on_a_complete_case_becomes_a_decision(db: Session) -> None:
    case = make_case(db, "complete", status="complete")
    add_validation(db, case)

    refresh_organization(db, case.organization_id)

    assert len(reviews(db, case)) == 1
    assert incidents(db, case.organization_id) == []
    assert case.status == "complete"


def soften(db: Session, case: models.Case, **outcomes: str) -> None:
    case_type = db.get(models.CaseType, case.case_type_id)
    case_type.decision_rules = {
        "rule_outcomes": {key.replace("__", ":"): v for key, v in outcomes.items()}
    }
    db.flush()


def test_a_warning_softened_to_pass_by_the_case_type_asks_nothing(db: Session) -> None:
    case = make_case(db, "softened")
    add_validation(db, case)
    soften(db, case, format__iban="pass")

    assert refresh_organization(db, case.organization_id) == 0
    assert reviews(db, case) == []
    assert incidents(db, case.organization_id) == []


def test_a_check_softened_to_a_warning_becomes_a_decision(db: Session) -> None:
    case = make_case(db, "softened-to-warning")
    add_validation(db, case, "human_review")
    soften(db, case, format__iban="warning")

    assert refresh_organization(db, case.organization_id) == 0
    (review,) = reviews(db, case)
    assert review.priority == "low"


def test_a_security_check_cannot_be_softened_out_of_the_incidents(db: Session) -> None:
    case = make_case(db, "security")
    add_validation(db, case, rule_key="security:prompt_injection", title="Contenu suspect")
    soften(db, case, security__prompt_injection="pass")

    assert refresh_organization(db, case.organization_id) == 1
    assert reviews(db, case) == []


def test_a_decision_is_withdrawn_once_the_warning_is_gone(db: Session) -> None:
    case = make_case(db, "withdrawn")
    validation = add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)

    validation.result = "pass"
    db.flush()
    refresh_organization(db, case.organization_id)

    assert review.status == "resolved"
    assert review.decision == "withdrawn"
    assert review.comment == WARNING_GONE
    assert review.resolved_at is not None
    assert case.status == "ready"
    event = db.scalar(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "review_withdrawn")
    )
    assert event.entity_id == review.id
    assert event.previous_value == {"status": "open"}
    assert event.new_value == {"status": "resolved", "decision": "withdrawn"}

    # Nobody decided anything: the same warning, back, is asked again.
    validation.result = "warning"
    db.flush()
    refresh_organization(db, case.organization_id)
    assert [item.status for item in reviews(db, case)].count("open") == 1
    assert incidents(db, case.organization_id) == []


def test_a_decision_someone_holds_is_not_withdrawn(db: Session) -> None:
    case = make_case(db, "held")
    validation = add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)
    review.locked_by = holder(db, case).id
    review.status = "in_progress"
    validation.result = "pass"
    db.flush()

    refresh_organization(db, case.organization_id)

    assert review.status == "in_progress"
    assert review.decision is None


def test_a_review_asked_by_the_pipeline_is_never_withdrawn(db: Session) -> None:
    case = make_case(db, "pipeline-review")
    add_validation(db, case, "pass")
    review = models.HumanReview(case_id=case.id, reason="Décision requise")
    db.add(review)
    db.flush()

    refresh_organization(db, case.organization_id)

    assert review.status == "open"


def test_the_priority_of_a_warning_decision_follows_the_checks(db: Session) -> None:
    case = make_case(db, "recomputed")
    add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)
    assert review.priority == "low"

    harder = add_validation(db, case, "blocked", rule_key="coherence:holder", title="Titulaire")
    refresh_organization(db, case.organization_id)
    assert review.priority == "high"
    event = db.scalar(
        select(models.AuditEvent).where(
            models.AuditEvent.event_type == "review_priority_recomputed"
        )
    )
    assert event.previous_value == {"priority": "low"}
    assert event.new_value == {"priority": "high"}

    harder.result = "pass"
    db.flush()
    refresh_organization(db, case.organization_id)
    assert review.priority == "low"
    assert incidents(db, case.organization_id) == []


def test_a_priority_set_by_hand_is_kept(db: Session) -> None:
    case = make_case(db, "by-hand")
    add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (review,) = reviews(db, case)
    review.priority = "urgent"
    db.add(
        models.AuditEvent(
            organization_id=case.organization_id,
            event_type="review_priority_changed",
            entity_type="review",
            entity_id=review.id,
            message="Priorité de la décision modifiée",
        )
    )
    db.flush()

    refresh_organization(db, case.organization_id)

    assert review.priority == "urgent"


def test_opening_the_same_warning_decision_twice_keeps_one(db: Session) -> None:
    case = make_case(db, "twice")

    _open_warning_review(db, case.organization_id, case.id, "low")
    _open_warning_review(db, case.organization_id, case.id, "low")

    assert len(reviews(db, case)) == 1


# --- 6. a finished case is never late ----------------------------------------------------

FINISHED = ["approved", "rejected", "complete", "completed", "ready", "closed"]


@pytest.mark.parametrize("status", FINISHED)
def test_a_finished_case_older_than_48_hours_raises_no_delay_incident(
    db: Session, status: str
) -> None:
    case = make_case(db, f"old-{status}", status=status, age=timedelta(days=5))

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []


@pytest.mark.parametrize("status", ["incomplete", "human_review", "blocked", "processing"])
def test_a_case_still_in_progress_after_48_hours_is_late(db: Session, status: str) -> None:
    case = make_case(db, f"late-{status}", status=status, age=timedelta(days=5))

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.source_key == f"sla:{case.id}:48h"
    assert incident.status == "open"


@pytest.mark.parametrize("status", FINISHED)
def test_a_delay_incident_closes_itself_once_the_case_is_finished(db: Session, status: str) -> None:
    case = make_case(db, f"closing-{status}", status="human_review", age=timedelta(days=5))
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)
    incident.locked_by = holder(db, case).id
    incident.locked_at = utcnow()

    case.status = status
    db.flush()
    assert refresh_organization(db, case.organization_id) == 0

    assert incident.status == "resolved"
    assert incident.resolution == SLA_NO_LONGER_LATE
    assert incident.resolved_at is not None
    assert incident.locked_by is None


def test_a_delay_incident_of_a_late_case_stays_open(db: Session) -> None:
    case = make_case(db, "still-late", status="incomplete", age=timedelta(days=5))
    refresh_organization(db, case.organization_id)
    refresh_organization(db, case.organization_id)

    (incident,) = incidents(db, case.organization_id)
    assert incident.status == "open"
    assert incident.resolution is None


# --- 5. evidence a person can read -------------------------------------------------------


def test_known_evidence_keys_are_rendered_in_french() -> None:
    assert evidence_lines(
        {
            "validation_id": "v-1",
            "title": "Contrôle IBAN",
            "rule_key": "format:iban",
            "value": "FR76 3000",
            "confidence": 0.42,
        }
    ) == [
        {"label": "Contrôle", "value": "Contrôle IBAN"},
        {"label": "Règle", "value": "format:iban"},
        {"label": "Valeur", "value": "FR76 3000"},
        {"label": "Confiance", "value": "42 %"},
    ]
    assert evidence_lines({"provider": "gmail", "expires_on": "2027-01-15", "days_left": 5}) == [
        {"label": "Fournisseur", "value": "Google"},
        {"label": "Date d’expiration", "value": "15/01/2027"},
        {"label": "Jours restants", "value": "5"},
    ]
    assert evidence_lines(
        {"received_at": "2026-12-01T09:30:00", "external_reference": "SUP-2026-000001"}
    ) == [
        {"label": "Reçu le", "value": "01/12/2026 09:30"},
        {"label": "Référence du dossier", "value": "SUP-2026-000001"},
    ]
    assert evidence_lines(
        {"attachment_id": "a-1", "filename": "rib.pdf", "status": "quarantined"}
    ) == [
        {"label": "Pièce", "value": "rib.pdf"},
        {"label": "État", "value": "En quarantaine"},
    ]
    assert evidence_lines({"mailbox_id": "m-1", "mailbox_name": "Facturation"}) == [
        {"label": "Boîte", "value": "Facturation"}
    ]
    assert evidence_lines({"email_id": "e-1", "subject": "Votre dossier"}) == [
        {"label": "Objet", "value": "Votre dossier"}
    ]


def test_unknown_and_nested_evidence_is_humanised() -> None:
    assert evidence_lines(
        {
            "content_used_as_instruction": False,
            "missing": ["iban", "siret"],
            "left_field": {"label": "Titulaire", "value": "ACME", "deep": {"a": 1}},
            "attachments": [{"id": "a-1", "filename": "scan.pdf", "status": "unreadable"}],
            "empty": None,
            "blank": "",
        }
    ) == [
        {"label": "Contenu suivi comme une instruction", "value": "Non"},
        {"label": "Informations manquantes", "value": "iban, siret"},
        {"label": "Left field · Label", "value": "Titulaire"},
        {"label": "Left field · Valeur", "value": "ACME"},
        {"label": "Left field · Deep", "value": '{"a": 1}'},
        {"label": "Pièces concernées", "value": "scan.pdf"},
    ]


def test_evidence_lines_of_missing_evidence_are_empty() -> None:
    assert evidence_lines(None) == []
    assert evidence_lines({}) == []


def decide(db: Session, case: models.Case) -> str:
    from app.pipeline import _decision

    case.completeness_score = 100
    return str(_decision(db, case, {})["status"])


def test_a_complete_case_with_a_warning_waits_for_a_decision(db: Session) -> None:
    case = make_case(db, "held")
    add_validation(db, case, result="warning")
    assert decide(db, case) == "human_review"
    assert case.risk_level == "medium"


def test_a_complete_case_without_warning_is_ready(db: Session) -> None:
    case = make_case(db, "clean")
    add_validation(db, case, result="pass")
    assert decide(db, case) == "ready"


def test_an_incomplete_case_with_a_warning_stays_incomplete(db: Session) -> None:
    from app.pipeline import _decision

    case = make_case(db, "partial")
    add_validation(db, case, result="warning")
    case.completeness_score = 40
    assert _decision(db, case, {})["status"] == "incomplete"


def test_a_warning_softened_by_the_case_type_does_not_hold_the_case(db: Session) -> None:
    case = make_case(db, "soft")
    validation = add_validation(db, case, result="warning")
    case_type = db.get(models.CaseType, case.case_type_id)
    assert case_type
    case_type.decision_rules = {"rule_outcomes": {validation.rule_key: "pass"}}
    assert decide(db, case) == "ready"


def test_a_security_warning_does_not_hold_the_case(db: Session) -> None:
    case = make_case(db, "secure")
    add_validation(db, case, result="warning", rule_key="security:prompt_injection")
    assert decide(db, case) == "ready"


def test_recounting_what_is_missing_keeps_a_case_waiting_for_its_decision(db: Session) -> None:
    from app.pipeline import _automatic_response
    from app.services import validate_case

    case = make_case(db, "recount")
    add_validation(db, case, result="warning")
    validate_case(db, case)
    # The warning is still there after the recount: the case waits, with one decision opened.
    assert case.status == "human_review"
    reviews = db.scalars(
        select(models.HumanReview).where(models.HumanReview.case_id == case.id)
    ).all()
    assert len(reviews) == 1

    # The reply step recounts too, and says nothing to the correspondent meanwhile.
    outcome = _automatic_response(db, case, {})
    assert case.status == "human_review"
    assert outcome["_status"] == "skipped"


def test_a_softened_warning_lets_the_recount_say_complete(db: Session) -> None:
    from app.services import validate_case

    case = make_case(db, "softcount")
    validation = add_validation(db, case, result="warning")
    case_type = db.get(models.CaseType, case.case_type_id)
    assert case_type
    case_type.decision_rules = {"rule_outcomes": {validation.rule_key: "pass"}}
    validate_case(db, case)
    assert case.status == "complete"


def test_a_setting_never_turns_a_passed_check_into_a_question() -> None:
    from app.schemas import settled_result

    outcomes = {"format:iban": "warning", "security:prompt_injection": "pass"}
    assert settled_result(outcomes, "format:iban", "pass") == "pass"
    assert settled_result(outcomes, "format:iban", "human_review") == "warning"
    assert settled_result(outcomes, "format:siren", "warning") == "warning"
    assert settled_result(outcomes, "security:prompt_injection", "warning") == "warning"
    assert settled_result(None, "format:iban", "warning") == "warning"
