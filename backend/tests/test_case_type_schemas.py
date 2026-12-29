import pytest
from pydantic import ValidationError

from app.schemas import CaseTypeIn, FieldIn


def test_case_type_accepts_versioned_automation_configuration() -> None:
    item = CaseTypeIn.model_validate(
        {
            "name": "Onboarding fournisseur",
            "response_templates": {
                "incomplete": {
                    "subject": "[{{reference}}] Pièces manquantes",
                    "body": "Merci de transmettre {{missing_fields}}.{{comment}}",
                }
            },
            "decision_rules": {
                "minimum_completeness": 90,
                "rule_outcomes": {"rib_holder_company_match": "human_review"},
            },
        }
    )
    assert item.response_templates["incomplete"].subject.startswith("[")
    assert item.decision_rules["minimum_completeness"] == 90


@pytest.mark.parametrize(
    "payload",
    [
        {
            "response_templates": {
                "incomplete": {
                    "subject": "{{secret}}",
                    "body": "Corps",
                }
            }
        },
        {"decision_rules": {"minimum_completeness": 101}},
        {"decision_rules": {"minimum_completeness": True}},
        {"decision_rules": {"minimum_completeness": False}},
        {"decision_rules": {"rule_outcomes": {"rule": "auto_approve"}}},
    ],
)
def test_case_type_rejects_unsafe_automation_configuration(payload: dict) -> None:
    with pytest.raises(ValidationError):
        CaseTypeIn.model_validate({"name": "Type", **payload})


def test_field_contract_validates_sources_and_document_types() -> None:
    field = FieldIn.model_validate(
        {
            "key": "iban",
            "label": "IBAN",
            "description": "Coordonnées bancaires",
            "field_type": "iban",
            "accepted_sources": ["attachment", "attachment"],
            "allowed_document_types": ["bank_details"],
        }
    )
    assert field.accepted_sources == ["attachment"]
    with pytest.raises(ValidationError):
        FieldIn.model_validate(
            {
                "key": "iban",
                "label": "IBAN",
                "description": "IBAN",
                "field_type": "unknown",
                "accepted_sources": ["internet"],
            }
        )
