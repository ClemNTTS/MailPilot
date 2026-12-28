"""What happens to a review is written on the review itself, wherever it happens.

Its history (`GET /api/v1/reviews/{id}`) reads the journal by review: a review opened or
closed without an event of its own has a history with a hole in it.
"""

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app import models, pipeline
from app.services import validate_case

# Run a second time on PostgreSQL in CI: see tests/conftest.py.
pytestmark = pytest.mark.postgres


@pytest.fixture
def db(database_engine: Engine) -> Iterator[Session]:
    with Session(database_engine) as session:
        yield session


def journal(db: Session, review: models.HumanReview) -> list[models.AuditEvent]:
    db.flush()
    return list(
        db.scalars(
            select(models.AuditEvent)
            .where(
                models.AuditEvent.entity_type == "review",
                models.AuditEvent.entity_id == review.id,
            )
            .order_by(models.AuditEvent.created_at, models.AuditEvent.id)
        )
    )


def reviews(db: Session, case: models.Case) -> list[models.HumanReview]:
    db.flush()
    return list(db.scalars(select(models.HumanReview).where(models.HumanReview.case_id == case.id)))


def two_names(db: Session, slug: str, on_failure: str) -> models.Case:
    """A case whose two names disagree, with what the case type says to do about it."""
    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    case_type = models.CaseType(organization_id=organization.id, name="Fournisseur")
    db.add(case_type)
    db.flush()
    company = models.FieldDefinition(
        case_type_id=case_type.id,
        key="company_name",
        label="Raison sociale",
        description="",
        field_type="text",
        required=True,
        validation_rules={
            "cross_checks": [
                {"with": "account_holder", "operator": "equals", "on_failure": on_failure}
            ]
        },
    )
    holder = models.FieldDefinition(
        case_type_id=case_type.id,
        key="account_holder",
        label="Titulaire du compte",
        description="",
        field_type="text",
        required=True,
    )
    db.add_all([company, holder])
    db.flush()
    case = models.Case(
        organization_id=organization.id,
        case_type_id=case_type.id,
        external_reference=f"MP-{slug}",
        title="Test",
        sender_email="a@example.com",
    )
    db.add(case)
    db.flush()
    for field, value in ((company, "ALPHA SAS"), (holder, "BETA SARL")):
        db.add(
            models.ExtractedFieldValue(
                case_id=case.id,
                field_definition_id=field.id,
                display_value=value,
                raw_value=value,
                confidence=0.95,
                source_type="email",
                extraction_method="test",
            )
        )
    db.flush()
    return case


def asked_once(db: Session, case: models.Case, origin: str) -> None:
    (review,) = reviews(db, case)
    (event,) = journal(db, review)
    assert event.event_type == "review_created"
    assert event.organization_id == case.organization_id and event.case_id == case.id
    assert event.new_value == {
        "priority": review.priority,
        "origin": origin,
        "reason": review.reason,
    }


@pytest.mark.parametrize("on_failure", ["human_review", "warning"])
def test_a_review_asked_by_a_check_is_written_on_the_review(db: Session, on_failure: str) -> None:
    case = two_names(db, f"check-{on_failure}", on_failure)

    validate_case(db, case)

    assert case.status == "human_review"
    asked_once(db, case, "validation")
    # Checked again, neither the review nor its event is doubled.
    validate_case(db, case)
    asked_once(db, case, "validation")


def test_a_review_asked_by_the_review_step_is_written_on_the_review(db: Session) -> None:
    case = two_names(db, "step", "human_review")
    case.status = "human_review"

    pipeline._review(db, case, {})

    asked_once(db, case, "pipeline")
    pipeline._review(db, case, {})
    asked_once(db, case, "pipeline")
