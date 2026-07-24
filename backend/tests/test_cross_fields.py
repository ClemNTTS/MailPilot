from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.cross_fields import evaluate_cross_field
from app.database import Base
from app.services import validate_case


def test_cross_field_operators_are_generic() -> None:
    assert evaluate_cross_field(
        "equals",
        "Société Démo SAS",
        "societe demo sas",
        left_label="Raison sociale",
        right_label="Titulaire",
    ).valid
    assert not evaluate_cross_field(
        "contains", "ALPHA SAS", "BETA", left_label="Raison sociale", right_label="Titulaire"
    ).valid
    assert evaluate_cross_field(
        "date_before", "2025-01-01", "2026-01-01", left_label="Début", right_label="Fin"
    ).valid


def test_configured_inconsistency_lowers_confidence_and_requires_review() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="cross-org")
        db.add(org)
        db.flush()
        case_type = models.CaseType(
            organization_id=org.id, name="Fournisseur", version=1, status="published"
        )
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
                    {"with": "account_holder", "operator": "equals", "on_failure": "human_review"}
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
            organization_id=org.id,
            case_type_id=case_type.id,
            external_reference="SUP-2026-000001",
            title="Test",
            sender_email="a@example.com",
        )
        db.add(case)
        db.flush()
        first = models.ExtractedFieldValue(
            case_id=case.id,
            field_definition_id=company.id,
            display_value="ALPHA SAS",
            raw_value="ALPHA SAS",
            confidence=0.94,
            source_type="email",
            extraction_method="llm",
        )
        second = models.ExtractedFieldValue(
            case_id=case.id,
            field_definition_id=holder.id,
            display_value="BETA SARL",
            raw_value="BETA SARL",
            confidence=0.91,
            source_type="attachment",
            extraction_method="llm",
        )
        db.add_all([first, second])
        db.flush()
        validate_case(db, case)
        db.flush()
        result = db.scalar(
            select(models.ValidationResult).where(
                models.ValidationResult.rule_key == "cross:company_name:equals:account_holder"
            )
        )
        assert result and result.result == "human_review"
        assert (
            result.evidence["left_value"] == "ALPHA SAS"
            and result.evidence["right_value"] == "BETA SARL"
        )
        assert (
            first.confidence == 0.49 and second.confidence == 0.49 and case.status == "human_review"
        )


def test_low_confidence_is_reviewed_for_any_field_type() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="confidence-org")
        db.add(org)
        db.flush()
        db.add(
            models.OrganizationSettings(
                organization_id=org.id, human_review_threshold=0.75, high_confidence_threshold=0.9
            )
        )
        case_type = models.CaseType(organization_id=org.id, name="Contrat")
        db.add(case_type)
        db.flush()
        field = models.FieldDefinition(
            case_type_id=case_type.id,
            key="contract_date",
            label="Date du contrat",
            description="",
            field_type="date",
            required=True,
        )
        db.add(field)
        db.flush()
        case = models.Case(
            organization_id=org.id,
            case_type_id=case_type.id,
            external_reference="LOW-1",
            title="Test",
            sender_email="a@example.com",
        )
        db.add(case)
        db.flush()
        value = models.ExtractedFieldValue(
            case_id=case.id,
            field_definition_id=field.id,
            display_value="2026-01-10",
            raw_value="10/01/2026",
            confidence=0.61,
            source_type="attachment",
            extraction_method="mistral",
        )
        db.add(value)
        db.flush()
        validate_case(db, case)
        db.flush()
        result = db.scalar(
            select(models.ValidationResult).where(
                models.ValidationResult.rule_key == "format:contract_date"
            )
        )
        assert result and result.result == "human_review" and result.evidence["confidence"] == 0.61
        assert case.status == "human_review"
