import re
import unicodedata
from difflib import SequenceMatcher
from collections.abc import Sequence

from . import models

LEGAL_WORDS = {
    "sas",
    "sasu",
    "sarl",
    "sa",
    "eurl",
    "sci",
    "scop",
    "association",
    "societe",
    "company",
    "limited",
    "ltd",
    "inc",
    "gmbh",
}
PERSON_TITLES = {"m", "mr", "mme", "madame", "monsieur", "mrs", "dr"}
IDENTITY_KEYS = {
    "company_name",
    "raison_sociale",
    "legal_name",
    "organization_name",
    "organisation_name",
    "supplier_name",
    "vendor_name",
    "nom_entreprise",
    "denomination",
}
IDENTITY_TERMS = (
    "raison sociale",
    "dénomination",
    "denomination",
    "nom entreprise",
    "company name",
    "legal name",
    "fournisseur",
    "supplier",
    "société",
    "societe",
)


def normalized_tokens(value: str) -> list[str]:
    folded = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower()
    return [
        token
        for token in re.findall(r"[a-z0-9]+", folded)
        if token not in LEGAL_WORDS | PERSON_TITLES
    ]


def name_similarity(left: str, right: str) -> float:
    left_tokens = normalized_tokens(left)
    right_tokens = normalized_tokens(right)
    if not left_tokens or not right_tokens:
        return 0
    left_text = "".join(left_tokens)
    right_text = "".join(right_tokens)
    sequence = SequenceMatcher(None, left_text, right_text).ratio()
    left_set = set(left_tokens)
    right_set = set(right_tokens)
    overlap = len(left_set & right_set) / max(1, max(len(left_set), len(right_set)))
    if left_set == right_set:
        return 1.0
    return 0.65 * overlap + 0.35 * sequence


def identity_field(fields: Sequence[models.FieldDefinition]) -> models.FieldDefinition | None:
    for field in fields:
        if field.key.lower() in IDENTITY_KEYS:
            return field
    for field in fields:
        searchable = f"{field.key} {field.label} {field.description}".lower()
        if any(term in searchable for term in IDENTITY_TERMS):
            return field
    return None


def bank_field(fields: Sequence[models.FieldDefinition]) -> models.FieldDefinition | None:
    return next(
        (
            field
            for field in fields
            if field.field_type == "iban"
            or field.key.lower() in {"iban", "rib", "bank_account", "bank_details"}
        ),
        None,
    )


def holder_threshold(field: models.FieldDefinition) -> float:
    configured = (field.validation_rules or {}).get("holder_match_threshold", 0.62)
    try:
        return min(1.0, max(0.0, float(configured)))
    except (TypeError, ValueError):
        return 0.62
