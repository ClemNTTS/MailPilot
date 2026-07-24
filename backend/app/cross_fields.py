import re
import unicodedata
from dataclasses import dataclass
from datetime import date
from typing import Any


@dataclass(frozen=True)
class CrossFieldOutcome:
    valid: bool
    explanation: str
    evidence: dict[str, Any]


def _text(value: object) -> str:
    normalized = unicodedata.normalize("NFKD", str(value))
    plain = "".join(character for character in normalized if not unicodedata.combining(character))
    return re.sub(r"[^a-z0-9]+", " ", plain.casefold()).strip()


def _country(value: object) -> str:
    aliases = {
        "france": "FR",
        "belgique": "BE",
        "belgium": "BE",
        "allemagne": "DE",
        "germany": "DE",
        "espagne": "ES",
        "spain": "ES",
        "italie": "IT",
        "italy": "IT",
    }
    normalized = _text(value)
    return aliases.get(normalized, normalized.upper())


def evaluate_cross_field(
    operator: str, left: object, right: object, *, left_label: str, right_label: str
) -> CrossFieldOutcome:
    evidence: dict[str, Any] = {
        "operator": operator,
        "left_field": left_label,
        "left_value": str(left),
        "right_field": right_label,
        "right_value": str(right),
    }
    if operator == "equals":
        valid = _text(left) == _text(right)
    elif operator == "not_equals":
        valid = _text(left) != _text(right)
    elif operator == "contains":
        valid = _text(right) in _text(left)
    elif operator == "date_before":
        valid = date.fromisoformat(str(left)) < date.fromisoformat(str(right))
    elif operator == "date_after":
        valid = date.fromisoformat(str(left)) > date.fromisoformat(str(right))
    elif operator == "country_matches_iban":
        declared = _country(left)
        iban_country = re.sub(r"\s+", "", str(right)).upper()[:2]
        evidence.update({"declared_country": declared, "iban_country": iban_country})
        valid = declared == iban_country
    else:
        raise ValueError(f"Opérateur de cohérence inconnu : {operator}")
    explanation = (
        f"{left_label} est cohérent avec {right_label}."
        if valid
        else f"Incohérence détectée entre {left_label} et {right_label}."
    )
    return CrossFieldOutcome(valid=valid, explanation=explanation, evidence=evidence)
