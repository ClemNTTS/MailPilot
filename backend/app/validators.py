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
    # Well formed, but nothing could prove it right: shown as "to check", never as valid.
    uncertain: bool = False


def _luhn(digits: str) -> bool:
    total = 0
    for index, char in enumerate(reversed(digits)):
        digit = int(char)
        if index % 2:
            digit = digit * 2 - 9 if digit > 4 else digit * 2
        total += digit
    # A run of zeros satisfies the key and identifies nobody.
    return total % 10 == 0 and digits.strip("0") != ""


LA_POSTE = "356000000"  # its establishments follow another rule than Luhn


def _siret(digits: str) -> bool:
    if digits.startswith(LA_POSTE) and digits != LA_POSTE + "00048":
        return sum(int(char) for char in digits) % 5 == 0
    return _luhn(digits)


def _registration(normalized: str) -> ValidationOutcome:
    """French company numbers carry a check digit: a typo is caught without any lookup.
    Anything else may be a foreign number, so it passes, flagged as not verified."""

    def wrong(name: str) -> ValueError:
        return ValueError(
            f"Ce numéro a la forme d’un {name} mais sa clé de contrôle est fausse : "
            "un chiffre est probablement erroné."
        )

    def right(kind: str, text: str, siren: str) -> ValidationOutcome:
        return ValidationOutcome(True, normalized, text, {"kind": kind, "siren": siren})

    if re.fullmatch(r"\d{9}", normalized):
        if not _luhn(normalized):
            raise wrong("SIREN")
        return right("siren", "SIREN valide (clé de contrôle vérifiée).", normalized)
    if re.fullmatch(r"\d{14}", normalized):
        if not _siret(normalized):
            raise wrong("SIRET")
        return right("siret", "SIRET valide (clé de contrôle vérifiée).", normalized[:9])
    vat = re.fullmatch(r"FR([0-9A-Z]{2})(\d{9})", normalized)
    if vat:
        key, siren = vat.groups()
        if not _luhn(siren) or (key.isdigit() and int(key) != (12 + 3 * (int(siren) % 97)) % 97):
            raise wrong("numéro de TVA français")
        if not key.isdigit():
            return ValidationOutcome(
                True,
                normalized,
                "Numéro de TVA français : le SIREN est vérifié, mais la clé en lettres ne "
                "peut pas être contrôlée ici : à vérifier.",
                {"kind": "vat_fr", "siren": siren},
                uncertain=True,
            )
        return right("vat_fr", "Numéro de TVA français valide (clé vérifiée).", siren)
    rcs = re.fullmatch(r"RCS[A-Z]*?[AB]?(\d{9})", normalized)
    if rcs:
        if not _luhn(rcs.group(1)):
            raise wrong("numéro RCS")
        return right("rcs", "Numéro RCS valide (clé du SIREN vérifiée).", rcs.group(1))
    return ValidationOutcome(
        True,
        normalized,
        "Format non reconnu : ni SIREN (9 chiffres), ni SIRET (14 chiffres), ni numéro de "
        "TVA français. Il peut s’agir d’un numéro étranger : à vérifier.",
        {"kind": "unknown"},
        uncertain=True,
    )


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
            if not rules.get("regex"):
                # Foreign registers write theirs with slashes or underscores ("HRB 12345/B").
                normalized = re.sub(r"[\s/_]", "", normalized)
                if not re.fullmatch(r"[A-Z0-9]{4,31}", normalized):
                    raise ValueError("Numéro d’immatriculation invalide")
                return _registration(normalized)
            pattern = str(rules["regex"])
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
