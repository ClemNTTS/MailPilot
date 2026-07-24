from typing import Any

from . import models
from .cross_fields import evaluate_cross_field
from .validators import validate_value

OPERATORS = {
    "equals",
    "not_equals",
    "contains",
    "date_before",
    "date_after",
    "country_matches_iban",
}
FAILURE_RESULTS = {"warning", "human_review", "blocked"}


def configuration_errors(fields: list[models.FieldDefinition]) -> list[str]:
    errors: list[str] = []
    keys = [field.key for field in fields]
    known = set(keys)
    if len(keys) != len(known):
        errors.append("Les clés de champs doivent être uniques.")
    for field in fields:
        rules = field.validation_rules or {}
        checks = rules.get("cross_checks", [])
        if not isinstance(checks, list):
            errors.append(f"{field.label} : cross_checks doit être une liste.")
            continue
        for index, check in enumerate(checks, 1):
            if not isinstance(check, dict):
                errors.append(f"{field.label} : cohérence #{index} invalide.")
                continue
            if check.get("with") not in known:
                errors.append(f"{field.label} : le champ lié « {check.get('with')} » n’existe pas.")
            if check.get("operator", "equals") not in OPERATORS:
                errors.append(f"{field.label} : opérateur « {check.get('operator')} » inconnu.")
            if check.get("on_failure", "human_review") not in FAILURE_RESULTS:
                errors.append(f"{field.label} : décision d’échec invalide.")
    return errors


def evaluate_configuration(
    fields: list[models.FieldDefinition], values: dict[str, Any]
) -> dict[str, Any]:
    errors = configuration_errors(fields)
    outcomes: list[dict[str, Any]] = []
    by_key = {field.key: field for field in fields}
    for field in fields:
        raw = values.get(field.key)
        if raw in (None, ""):
            outcomes.append(
                {
                    "key": field.key,
                    "result": "blocked" if field.required else "warning",
                    "message": "Valeur obligatoire absente."
                    if field.required
                    else "Valeur absente.",
                }
            )
            continue
        result = validate_value(field.field_type, str(raw), field.validation_rules or {})
        outcomes.append(
            {
                "key": field.key,
                "result": "pass"
                if result.valid
                else str((field.validation_rules or {}).get("on_failure", "human_review")),
                "message": result.explanation,
                "normalized": result.normalized,
                "evidence": result.evidence,
            }
        )
    for field in fields:
        for check in (field.validation_rules or {}).get("cross_checks", []):
            other = by_key.get(str(check.get("with")))
            left = values.get(field.key)
            right = values.get(other.key) if other else None
            if not other or left in (None, "") or right in (None, ""):
                continue
            try:
                cross_result = evaluate_cross_field(
                    str(check.get("operator", "equals")),
                    left,
                    right,
                    left_label=field.label,
                    right_label=other.label,
                )
            except (ValueError, TypeError) as exc:
                outcomes.append(
                    {
                        "key": f"{field.key}:{other.key}",
                        "result": "human_review",
                        "message": str(exc),
                    }
                )
            else:
                outcomes.append(
                    {
                        "key": f"{field.key}:{other.key}",
                        "result": "pass"
                        if cross_result.valid
                        else str(check.get("on_failure", "human_review")),
                        "message": cross_result.explanation,
                        "evidence": cross_result.evidence,
                    }
                )
    return {
        "valid_configuration": not errors,
        "configuration_errors": errors,
        "outcomes": outcomes,
        "would_publish": not errors
        and all(item["result"] not in {"blocked", "human_review"} for item in outcomes),
    }
