"""Which checks become incidents, and which are already handled in another queue."""

from collections.abc import Iterator
from datetime import timedelta

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.database import Base, utcnow
from app.exceptions.service import (
    HANDLED_ELSEWHERE,
    STALE_RESOLUTION,
    refresh_organization,
)


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def make_case(db: Session, slug: str, *, age: timedelta = timedelta(0)) -> models.Case:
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
        status="review",
        received_at=utcnow() - age,
    )
    db.add(case)
    db.flush()
    return case


def add_validation(
    db: Session,
    case: models.Case,
    *,
    rule_key: str = "format:iban",
    result: str = "human_review",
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


def add_review(db: Session, case: models.Case, status: str = "open") -> models.HumanReview:
    review = models.HumanReview(case_id=case.id, status=status, reason="Décision requise")
    db.add(review)
    db.flush()
    return review


def add_execution(db: Session, case: models.Case) -> models.PipelineExecution:
    execution = models.PipelineExecution(case_id=case.id, status="failed")
    db.add(execution)
    db.flush()
    return execution


def incidents(db: Session, organization_id: str) -> list[models.OperationalException]:
    return list(
        db.scalars(
            select(models.OperationalException).where(
                models.OperationalException.organization_id == organization_id
            )
        )
    )


@pytest.mark.parametrize("result", ["warning", "human_review", "blocked", "fail"])
def test_missing_required_fields_never_raise_an_incident(db: Session, result: str) -> None:
    case = make_case(db, "required-fields")
    add_validation(db, case, rule_key="required_fields", result=result, title="Champs requis")

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []


def test_a_check_to_review_on_a_case_without_review_raises_an_incident(db: Session) -> None:
    case = make_case(db, "no-review")
    validation = add_validation(db, case, result="human_review")

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.source_key == f"validation:{validation.id}"
    assert incident.case_id == case.id
    assert incident.status == "open"
    assert incident.risk_level == "medium"
    assert incident.priority == "normal"
    assert incident.pipeline_step == "validation"


def test_a_blocked_check_on_a_case_without_review_raises_an_urgent_incident(db: Session) -> None:
    case = make_case(db, "blocked-no-review")
    add_validation(db, case, result="blocked")

    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)
    assert incident.risk_level == "high"
    assert incident.priority == "urgent"


def test_a_passing_check_raises_no_incident(db: Session) -> None:
    case = make_case(db, "passing")
    add_validation(db, case, result="pass")

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []


@pytest.mark.parametrize("review_status", ["open", "in_progress"])
@pytest.mark.parametrize("result", ["warning", "human_review", "blocked"])
def test_checks_of_a_case_under_review_are_not_repeated_as_incidents(
    db: Session, review_status: str, result: str
) -> None:
    case = make_case(db, "under-review")
    add_validation(db, case, result=result)
    add_review(db, case, review_status)

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []


def test_a_resolved_review_does_not_hide_the_checks_of_its_case(db: Session) -> None:
    case = make_case(db, "review-resolved-first")
    validation = add_validation(db, case, result="human_review")
    add_review(db, case, "resolved")

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.source_key == f"validation:{validation.id}"
    assert incident.status == "open"


def test_a_check_already_decided_by_a_person_does_not_come_back_as_an_incident(
    db: Session,
) -> None:
    case = make_case(db, "review-then-closed")
    add_validation(db, case, result="blocked")
    review = add_review(db, case, "open")
    refresh_organization(db, case.organization_id)

    review.status = "resolved"
    review.resolved_at = utcnow() + timedelta(seconds=1)
    db.flush()

    assert refresh_organization(db, case.organization_id) == 0
    assert incidents(db, case.organization_id) == []


def test_a_check_written_after_the_decision_is_judged_afresh(db: Session) -> None:
    case = make_case(db, "analysed-again")
    review = add_review(db, case, "resolved")
    review.resolved_at = utcnow() - timedelta(hours=1)
    db.flush()
    validation = add_validation(db, case, result="blocked")

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.source_key == f"validation:{validation.id}"
    assert incident.status == "open"


def test_one_open_review_is_enough_among_resolved_ones(db: Session) -> None:
    case = make_case(db, "several-reviews")
    add_validation(db, case, result="warning")
    add_review(db, case, "resolved")
    add_review(db, case, "in_progress")

    assert refresh_organization(db, case.organization_id) == 0


@pytest.mark.parametrize(
    ("rule_key", "title"),
    [
        ("security:prompt_injection", "Contenu suspect"),
        ("security:content", "Instruction malveillante détectée"),
        ("security:content", "PROMPT caché dans la pièce"),
    ],
)
@pytest.mark.parametrize("review_status", ["open", "in_progress"])
def test_a_manipulation_attempt_is_reported_even_under_review(
    db: Session, rule_key: str, title: str, review_status: str
) -> None:
    case = make_case(db, "injection")
    add_validation(db, case, rule_key=rule_key, result="human_review", title=title)
    add_review(db, case, review_status)

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.exception_type == "prompt_injection"
    assert incident.status == "open"


def test_only_the_manipulation_attempt_is_reported_on_a_case_under_review(db: Session) -> None:
    case = make_case(db, "injection-mixed")
    add_validation(db, case, result="warning")
    add_validation(db, case, rule_key="required_fields", result="warning", title="Champs requis")
    injection = add_validation(
        db, case, rule_key="security:prompt_injection", result="blocked", title="Contenu suspect"
    )
    add_review(db, case, "open")

    assert refresh_organization(db, case.organization_id) == 1
    (incident,) = incidents(db, case.organization_id)
    assert incident.source_key == f"validation:{injection.id}"


def test_an_open_incident_is_closed_as_handled_elsewhere_when_a_review_opens(db: Session) -> None:
    case = make_case(db, "handled-elsewhere")
    add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)
    someone = models.User(
        organization_id=case.organization_id,
        email="someone@example.com",
        full_name="Someone",
        password_hash="x",
        role="operator",
    )
    db.add(someone)
    db.flush()
    incident.locked_by = someone.id
    incident.locked_at = utcnow()
    assert incident.status == "open"

    add_review(db, case, "open")
    assert refresh_organization(db, case.organization_id) == 0

    assert incident.status == "resolved"
    assert incident.resolution == HANDLED_ELSEWHERE
    assert incident.resolved_at is not None
    assert incident.locked_by is None
    assert incident.locked_at is None


def test_an_open_incident_is_closed_as_stale_when_its_check_passes(db: Session) -> None:
    case = make_case(db, "stale-pass")
    validation = add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)

    validation.result = "pass"
    db.flush()
    refresh_organization(db, case.organization_id)

    assert incident.status == "resolved"
    assert incident.resolution == STALE_RESOLUTION
    assert incident.resolution != HANDLED_ELSEWHERE


def test_an_open_incident_is_closed_as_stale_when_its_check_is_gone(db: Session) -> None:
    case = make_case(db, "stale-gone")
    validation = add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)

    db.delete(validation)
    db.flush()
    add_review(db, case, "open")
    refresh_organization(db, case.organization_id)

    assert incident.status == "resolved"
    assert incident.resolution == STALE_RESOLUTION


def test_a_check_that_passes_under_review_closes_its_incident_as_stale(db: Session) -> None:
    case = make_case(db, "stale-under-review")
    validation = add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)

    validation.result = "pass"
    add_review(db, case, "open")
    refresh_organization(db, case.organization_id)

    assert incident.resolution == STALE_RESOLUTION


def test_an_incident_already_resolved_by_hand_keeps_its_resolution(db: Session) -> None:
    case = make_case(db, "manual-resolution")
    add_validation(db, case)
    refresh_organization(db, case.organization_id)
    (incident,) = incidents(db, case.organization_id)
    incident.status = "resolved"
    incident.resolution = "Vérifié par téléphone."
    db.flush()

    add_review(db, case, "open")
    refresh_organization(db, case.organization_id)

    assert incident.resolution == "Vérifié par téléphone."


def test_a_review_in_one_organization_does_not_hide_incidents_of_another(db: Session) -> None:
    reviewed = make_case(db, "org-reviewed")
    other = make_case(db, "org-other")
    add_validation(db, reviewed)
    other_validation = add_validation(db, other)
    add_review(db, reviewed, "open")

    assert refresh_organization(db, reviewed.organization_id) == 0
    assert refresh_organization(db, other.organization_id) == 1

    assert incidents(db, reviewed.organization_id) == []
    (incident,) = incidents(db, other.organization_id)
    assert incident.source_key == f"validation:{other_validation.id}"
    assert incident.case_id == other.id


def test_refreshing_one_organization_leaves_the_incidents_of_another_open(db: Session) -> None:
    first = make_case(db, "org-first")
    second = make_case(db, "org-second")
    add_validation(db, first)
    add_validation(db, second)
    refresh_organization(db, first.organization_id)
    refresh_organization(db, second.organization_id)

    add_review(db, first, "open")
    refresh_organization(db, first.organization_id)
    refresh_organization(db, second.organization_id)

    (closed,) = incidents(db, first.organization_id)
    (kept,) = incidents(db, second.organization_id)
    assert closed.resolution == HANDLED_ELSEWHERE
    assert kept.status == "open"
    assert kept.resolution is None


def test_delay_and_failed_step_incidents_are_still_raised_under_review(db: Session) -> None:
    case = make_case(db, "other-sources", age=timedelta(days=3))
    add_validation(db, case, result="blocked")
    add_review(db, case, "open")
    step = models.PipelineStep(
        execution_id=add_execution(db, case).id,
        case_id=case.id,
        name="extraction",
        status="failed",
        attempts=3,
        idempotency_key="other-sources:extraction",
        error="Délai dépassé",
    )
    db.add(step)
    db.flush()

    assert refresh_organization(db, case.organization_id) == 2
    by_type = {item.exception_type: item for item in incidents(db, case.organization_id)}
    assert set(by_type) == {"sla_breach", "pipeline_error"}
    assert by_type["sla_breach"].source_key == f"sla:{case.id}:48h"
    assert by_type["pipeline_error"].source_key == f"pipeline-step:{step.id}"
    assert all(item.status == "open" for item in by_type.values())


def test_other_incident_sources_survive_the_opening_of_a_review(db: Session) -> None:
    case = make_case(db, "other-sources-kept", age=timedelta(days=3))
    add_validation(db, case)
    db.add(
        models.PipelineStep(
            execution_id=add_execution(db, case).id,
            case_id=case.id,
            name="extraction",
            status="failed",
            idempotency_key="other-sources-kept:extraction",
        )
    )
    db.flush()
    assert refresh_organization(db, case.organization_id) == 3

    add_review(db, case, "open")
    refresh_organization(db, case.organization_id)

    statuses = {item.exception_type: item.status for item in incidents(db, case.organization_id)}
    assert statuses == {
        "low_confidence": "resolved",
        "sla_breach": "open",
        "pipeline_error": "open",
    }
