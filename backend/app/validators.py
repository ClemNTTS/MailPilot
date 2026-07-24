import json
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import phonenumbers
from email_validator import EmailNotValidError, validate_email

from .services import normalize_iban


@dataclass(frozen=True)
class ValidationOutcome:
    valid: bool
    normalized: object
    explanation: str
    evidence: dict[str, object]


def _date(value: str, rules: dict[str, Any], with_time: bool = False) -> ValidationOutcome:
    parsed = (
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        if with_time
        else date.fromisoformat(value)
    )
    current = datetime.now(UTC).date()
    day = parsed.date() if isinstance(parsed, datetime) else parsed
    if rules.get("must_be_past") and day >= current:
        raise ValueError("La date doit être passée")
    if rules.get("must_be_future") and day <= current:
        raise ValueError("La date doit être future")
    maximum = rules.get("max_age_days")
    if maximum is not None and (current - day).days > int(maximum):
        raise ValueError(f"La date dépasse l’ancienneté maximale de {maximum} jours")
    return ValidationOutcome(
        True, parsed.isoformat(), "Date valide.", {"iso_value": parsed.isoformat()}
    )


def validate_value(
    field_type: str, value: str, rules: dict[str, Any] | None = None
) -> ValidationOutcome:
    rules = rules or {}
    raw = value.strip()
    try:
        if field_type == "iban":
            normalized = normalize_iban(raw)
            return ValidationOutcome(
                True,
                normalized,
                "IBAN valide (checksum MOD-97).",
                {"iban_country": normalized[:2], "checksum": "MOD-97"},
            )
        if field_type == "email":
            result = validate_email(raw, check_deliverability=False)
            normalized = result.normalized
            return ValidationOutcome(
                True,
                normalized,
                "Adresse e-mail valide.",
                {"domain": normalized.rsplit("@", 1)[-1]},
            )
        if field_type == "phone":
            region = str(rules.get("country") or "FR")
            parsed = phonenumbers.parse(raw, region)
            if not phonenumbers.is_valid_number(parsed):
                raise ValueError("Numéro de téléphone invalide")
            normalized = phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
            return ValidationOutcome(
                True,
                normalized,
                "Numéro de téléphone valide.",
                {"country_code": parsed.country_code, "format": "E.164"},
            )
        if field_type in {"date", "datetime"}:
            return _date(raw, rules, field_type == "datetime")
        if field_type == "registration_number":
            normalized = re.sub(r"[ .-]", "", raw).upper()
            pattern = str(rules.get("regex") or r"^[A-Z0-9]{4,31}$")
            if not re.fullmatch(pattern, normalized):
                raise ValueError("Numéro d’immatriculation invalide")
            return ValidationOutcome(
                True,
                normalized,
                "Numéro d’immatriculation conforme à la règle configurée.",
                {"pattern": pattern, "country": rules.get("country")},
            )
        if field_type == "integer":
            return ValidationOutcome(True, int(raw), "Entier valide.", {})
        if field_type == "decimal":
            return ValidationOutcome(
                True, str(Decimal(raw.replace(",", "."))), "Nombre décimal valide.", {}
            )
        if field_type == "boolean":
            values = {
                "true": True,
                "1": True,
                "yes": True,
                "oui": True,
                "false": False,
                "0": False,
                "no": False,
                "non": False,
            }
            if raw.casefold() not in values:
                raise ValueError("Valeur booléenne invalide")
            return ValidationOutcome(True, values[raw.casefold()], "Valeur booléenne valide.", {})
        if field_type == "enum":
            allowed = [str(item) for item in rules.get("allowed_values", [])]
            if allowed and raw not in allowed:
                raise ValueError("Valeur absente de la liste autorisée")
            return ValidationOutcome(True, raw, "Valeur autorisée.", {"allowed_values": allowed})
        if field_type == "json":
            return ValidationOutcome(True, json.loads(raw), "JSON valide.", {})
        minimum = int(rules.get("min_length", 0))
        maximum = int(rules.get("max_length", 1000000))
        if not minimum <= len(raw) <= maximum:
            raise ValueError("La longueur ne respecte pas la règle configurée")
        text_pattern = rules.get("regex")
        if text_pattern and not re.fullmatch(str(text_pattern), raw):
            raise ValueError("La valeur ne respecte pas l’expression régulière configurée")
        return ValidationOutcome(True, raw, "Valeur valide.", {"length": len(raw)})
    except (
        ValueError,
        TypeError,
        InvalidOperation,
        EmailNotValidError,
        json.JSONDecodeError,
        phonenumbers.NumberParseException,
    ) as exc:
        return ValidationOutcome(
            False, raw, str(exc), {"field_type": field_type, "rule_keys": sorted(rules)}
        )
