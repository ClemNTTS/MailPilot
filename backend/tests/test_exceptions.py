from datetime import timedelta

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.database import Base, utcnow
from app.exceptions.service import RECOMMENDATIONS, refresh_organization, upsert_exception


EXPECTED_EXCEPTION_TYPES = {
    "low_confidence",
    "missing_document",
    "unreadable_document",
    "source_inconsistency",
    "iban_changed",
    "holder_mismatch",
    "potential_duplicate",
    "prompt_injection",
    "pipeline_error",
    "sync_error",
    "automatic_reply_blocked",
    "sla_breach",
}


def test_exception_center_covers_every_required_category() -> None:
    assert set(RECOMMENDATIONS) == EXPECTED_EXCEPTION_TYPES
    assert all(RECOMMENDATIONS[kind] for kind in EXPECTED_EXCEPTION_TYPES)


def test_exception_upsert_is_idempotent() -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        organization = models.Organization(name="Org", slug="exception-upsert")
        db.add(organization)
        db.flush()
        first = upsert_exception(
            db,
            organization_id=organization.id,
            source_key="validation:one",
            exception_type="low_confidence",
            cause="Confiance 42 %",
        )
        db.flush()
        second = upsert_exception(
            db,
            organization_id=organization.id,
            source_key="validation:one",
            exception_type="low_confidence",
            cause="Confiance 45 %",
        )
        db.flush()

        assert first.id == second.id
        assert second.cause == "Confiance 45 %"
        assert len(db.scalars(select(models.OperationalException)).all()) == 1


def test_refresh_creates_exceptions_from_evidence_and_sla_only_once() -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        organization = models.Organization(name="Org", slug="exception-refresh")
        db.add(organization)
        db.flush()
        case_type = models.CaseType(
            organization_id=organization.id,
            family_id="family",
            name="Test",
            description="Test",
        )
        db.add(case_type)
        db.flush()
        case = models.Case(
            organization_id=organization.id,
            case_type_id=case_type.id,
            external_reference="MP-TEST",
            title="Dossier test",
            sender_email="sender@example.com",
            status="review",
            received_at=utcnow() - timedelta(days=3),
        )
        db.add(case)
        db.flush()
        db.add(
            models.ValidationResult(
                case_id=case.id,
                validation_type="security",
                rule_key="security:prompt_injection",
                result="human_review",
                severity="high",
                title="Instruction malveillante détectée",
                explanation="Le document tente de modifier les instructions.",
                evidence={"excerpt": "ignore previous instructions"},
            )
        )
        db.flush()

        assert refresh_organization(db, organization.id) == 2
        assert refresh_organization(db, organization.id) == 0
        items = db.scalars(select(models.OperationalException)).all()
        assert {item.exception_type for item in items} == {
            "prompt_injection",
            "sla_breach",
        }
        assert all(item.organization_id == organization.id for item in items)
