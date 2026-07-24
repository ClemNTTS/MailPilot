from types import SimpleNamespace

from app.case_type_config import configuration_errors, evaluate_configuration
from app.schemas import FieldIn
from pydantic import ValidationError
import pytest


def field(
    key: str, label: str, field_type: str = "text", required: bool = True, rules: dict | None = None
):
    return SimpleNamespace(
        key=key, label=label, field_type=field_type, required=required, validation_rules=rules or {}
    )


def test_configuration_rejects_unknown_dependencies_and_operators():
    fields = [
        field(
            "company", "Société", rules={"cross_checks": [{"with": "missing", "operator": "magic"}]}
        )
    ]
    errors = configuration_errors(fields)
    assert any("n’existe pas" in error for error in errors) and any(
        "inconnu" in error for error in errors
    )


def test_configuration_runs_format_and_cross_field_examples():
    fields = [
        field(
            "company",
            "Société",
            rules={
                "cross_checks": [
                    {"with": "holder", "operator": "equals", "on_failure": "human_review"}
                ]
            },
        ),
        field("holder", "Titulaire"),
        field("iban", "IBAN", "iban"),
    ]
    valid = evaluate_configuration(
        fields, {"company": "ACME SAS", "holder": "acme sas", "iban": "FR7630006000011234567890189"}
    )
    assert valid["valid_configuration"] and valid["would_publish"]
    inconsistent = evaluate_configuration(
        fields,
        {"company": "ACME SAS", "holder": "BETA SARL", "iban": "FR7630006000011234567890189"},
    )
    assert not inconsistent["would_publish"]
    assert any(item["result"] == "human_review" for item in inconsistent["outcomes"])


def test_field_schema_rejects_invalid_rule_json():
    with pytest.raises(ValidationError):
        FieldIn(
            key="amount",
            label="Montant",
            description="Montant",
            validation_rules={"min": 10, "max": 2},
        )
    with pytest.raises(ValidationError):
        FieldIn(key="name", label="Nom", description="Nom", validation_rules={"regex": "["})
    with pytest.raises(ValidationError):
        FieldIn(
            key="name",
            label="Nom",
            description="Nom",
            validation_rules={"cross_checks": {"with": "other"}},
        )
