from collections.abc import Iterator
from email.message import EmailMessage
from typing import Any

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.case_type_preview import preview_email
from app.database import Base
from app.schemas import LLMExtraction, LLMField
from app.services import validate_case
from app.validators import ValidationOutcome, validate_value

SIREN = "732829320"
SIRET = "73282932000074"
VAT = "FR44732829320"  # (12 + 3 * (732829320 % 97)) % 97 == 44


def check(value: str, rules: dict[str, Any] | None = None) -> ValidationOutcome:
    return validate_value("registration_number", value, rules)


def assert_wrong_key(outcome: ValidationOutcome, name: str) -> None:
    assert not outcome.valid
    assert not outcome.uncertain
    assert outcome.explanation == (
        f"Ce numéro a la forme d’un {name} mais sa clé de contrôle est fausse : "
        "un chiffre est probablement erroné."
    )
    assert outcome.evidence == {"field_type": "registration_number", "rule_keys": []}


# --- SIREN -----------------------------------------------------------------


@pytest.mark.parametrize("value", [SIREN, "443061841", "552100554", "356000000"])
def test_siren_with_a_correct_luhn_key_is_valid(value: str) -> None:
    outcome = check(value)
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == value
    assert outcome.evidence == {"kind": "siren", "siren": value}
    assert outcome.explanation == "SIREN valide (clé de contrôle vérifiée)."


@pytest.mark.parametrize("value", ["732829321", "123456789", "732829230"])
def test_siren_with_a_wrong_key_is_invalid(value: str) -> None:
    assert_wrong_key(check(value), "SIREN")


@pytest.mark.parametrize(
    "value", ["732 829 320", "732.829.320", "732-829-320", "  732 829 320  ", "7 3.2-8 29320"]
)
def test_siren_ignores_spaces_dots_and_dashes(value: str) -> None:
    outcome = check(value)
    assert outcome.valid and outcome.normalized == SIREN
    assert outcome.evidence["kind"] == "siren"


def test_invalid_number_keeps_the_raw_value_as_typed() -> None:
    outcome = check("  732 829 321 ")
    assert not outcome.valid
    assert outcome.normalized == "732 829 321"


# --- SIRET -----------------------------------------------------------------


@pytest.mark.parametrize("value", [SIRET, "732 829 320 00074", "732.829.320-00074"])
def test_siret_with_a_correct_luhn_key_is_valid_and_exposes_its_siren(value: str) -> None:
    outcome = check(value)
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == SIRET
    assert outcome.evidence == {"kind": "siret", "siren": SIREN}
    assert outcome.explanation == "SIRET valide (clé de contrôle vérifiée)."


@pytest.mark.parametrize("value", ["73282932000075", "73282932000047", "12345678901234"])
def test_siret_with_a_wrong_key_is_invalid(value: str) -> None:
    assert_wrong_key(check(value), "SIRET")


def test_la_poste_head_office_siret_follows_luhn() -> None:
    outcome = check("356 000 000 00048")
    assert outcome.valid and not outcome.uncertain
    assert outcome.evidence == {"kind": "siret", "siren": "356000000"}


def test_la_poste_establishment_is_valid_when_its_digit_sum_is_a_multiple_of_five() -> None:
    # Digit sum 45; the Luhn key of this number is wrong, which must not matter here.
    outcome = check("35600000049837")
    assert outcome.valid and not outcome.uncertain
    assert outcome.evidence == {"kind": "siret", "siren": "356000000"}


@pytest.mark.parametrize(
    "value",
    [
        "35600000049838",  # digit sum 46, Luhn wrong
        "35600000000113",  # digit sum 19, Luhn right: Luhn alone must not save it
    ],
)
def test_la_poste_establishment_is_invalid_when_its_digit_sum_is_not_a_multiple_of_five(
    value: str,
) -> None:
    assert_wrong_key(check(value), "SIRET")


# --- French VAT ------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "siren"),
    [
        (VAT, SIREN),
        ("FR 44 732 829 320", SIREN),
        ("fr44.732-829-320", SIREN),
        ("FR64443061841", "443061841"),
    ],
)
def test_french_vat_with_a_correct_key_is_valid(value: str, siren: str) -> None:
    outcome = check(value)
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == value.replace(" ", "").replace(".", "").replace("-", "").upper()
    assert outcome.evidence == {"kind": "vat_fr", "siren": siren}
    assert outcome.explanation == "Numéro de TVA français valide (clé vérifiée)."


@pytest.mark.parametrize(
    "value",
    [
        "FR45732829320",  # wrong numeric key, right SIREN
        "FR00732829320",
        "FR44732829321",  # SIREN with a wrong Luhn key
        "FR 44 732 829 321",
        "FRAB732829321",  # letter key does not excuse a wrong SIREN
    ],
)
def test_french_vat_with_a_wrong_key_or_siren_is_invalid(value: str) -> None:
    assert_wrong_key(check(value), "numéro de TVA français")


def test_french_vat_key_with_a_leading_zero_is_compared_as_a_number() -> None:
    # Smallest Luhn-valid SIREN whose VAT key is below 10.
    siren = next(
        candidate
        for candidate in (f"{number:09d}" for number in range(100000000, 100001000))
        if (12 + 3 * (int(candidate) % 97)) % 97 < 10 and check(candidate).valid
    )
    key = (12 + 3 * (int(siren) % 97)) % 97
    assert check(f"FR{key:02d}{siren}").valid
    assert not check(f"FR{key + 10:02d}{siren}").valid


# --- RCS -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "normalized", "siren"),
    [
        ("RCS Paris B 732 829 320", "RCSPARISB732829320", SIREN),
        ("rcs nanterre a 443 061 841", "RCSNANTERREA443061841", "443061841"),
        ("RCS Lyon 732829320", "RCSLYON732829320", SIREN),
        ("RCS 732.829.320", "RCS732829320", SIREN),
    ],
)
def test_rcs_with_a_correct_siren_key_is_valid(value: str, normalized: str, siren: str) -> None:
    outcome = check(value)
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == normalized
    assert outcome.evidence == {"kind": "rcs", "siren": siren}
    assert outcome.explanation == "Numéro RCS valide (clé du SIREN vérifiée)."


@pytest.mark.parametrize("value", ["RCS Paris B 732 829 321", "RCS 123456789"])
def test_rcs_with_a_wrong_siren_key_is_invalid(value: str) -> None:
    assert_wrong_key(check(value), "numéro RCS")


# --- Unknown formats and malformed values ----------------------------------


@pytest.mark.parametrize(
    ("value", "normalized"),
    [
        ("FR 789 H", "FR789H"),
        ("BE0403170701", "BE0403170701"),
        ("hrb 12345", "HRB12345"),
        ("1234", "1234"),
        ("7328293200", "7328293200"),  # 10 digits: neither SIREN nor SIRET
        ("A" * 31, "A" * 31),
    ],
)
def test_unknown_format_is_valid_but_uncertain(value: str, normalized: str) -> None:
    outcome = check(value)
    assert outcome.valid and outcome.uncertain
    assert outcome.normalized == normalized
    assert outcome.evidence == {"kind": "unknown"}
    assert outcome.explanation == (
        "Format non reconnu : ni SIREN (9 chiffres), ni SIRET (14 chiffres), ni numéro de "
        "TVA français. Il peut s’agir d’un numéro étranger : à vérifier."
    )


@pytest.mark.parametrize("value", ["", "   ", "123", "1 2.3", "AB#12", "é1234", "A" * 32])
def test_too_short_too_long_or_illegal_characters_are_invalid(value: str) -> None:
    outcome = check(value)
    assert not outcome.valid and not outcome.uncertain
    assert outcome.explanation == "Numéro d’immatriculation invalide"
    assert outcome.normalized == value.strip()


def test_recognised_formats_are_never_uncertain_and_other_types_neither() -> None:
    assert not check(SIREN).uncertain
    assert not validate_value("text", "FR 789 H").uncertain
    assert not validate_value("iban", "FR76 3000 6000 0112 3456 7890 189").uncertain


# --- Configured regex: previous behaviour ----------------------------------


def test_configured_regex_skips_the_key_check() -> None:
    outcome = check("123 456 789", {"regex": r"^\d{9}$", "country": "FR"})
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == "123456789"
    assert outcome.explanation == "Numéro d’immatriculation conforme à la règle configurée."
    assert outcome.evidence == {"pattern": r"^\d{9}$", "country": "FR"}


def test_configured_regex_accepts_a_foreign_format_without_uncertainty() -> None:
    outcome = check("be 0403.170.701", {"regex": r"BE\d{10}"})
    assert outcome.valid and not outcome.uncertain
    assert outcome.normalized == "BE0403170701"
    assert outcome.evidence == {"pattern": r"BE\d{10}", "country": None}


def test_configured_regex_rejects_a_valid_siren_that_does_not_match() -> None:
    outcome = check(SIREN, {"regex": r"\d{14}"})
    assert not outcome.valid
    assert outcome.explanation == "Numéro d’immatriculation invalide"
    assert outcome.evidence == {"field_type": "registration_number", "rule_keys": ["regex"]}


@pytest.mark.parametrize("rules", [None, {}, {"regex": ""}, {"regex": None}, {"country": "FR"}])
def test_missing_or_empty_regex_uses_the_key_check(rules: dict[str, Any] | None) -> None:
    assert check(SIREN, rules).evidence == {"kind": "siren", "siren": SIREN}
    assert not check("732829321", rules).valid
    assert check("FR 789 H", rules).uncertain


# --- validate_case ---------------------------------------------------------


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def run_case(
    db: Session,
    display_value: str,
    *,
    confidence: float = 0.97,
    rules: dict[str, Any] | None = None,
    manually_corrected: bool = False,
) -> tuple[models.ValidationResult, models.ExtractedFieldValue]:
    org = models.Organization(name="Org", slug="registration-org")
    db.add(org)
    db.flush()
    db.add(
        models.OrganizationSettings(
            organization_id=org.id, human_review_threshold=0.7, high_confidence_threshold=0.9
        )
    )
    case_type = models.CaseType(organization_id=org.id, name="Fournisseur")
    db.add(case_type)
    db.flush()
    field = models.FieldDefinition(
        case_type_id=case_type.id,
        key="registration",
        label="Immatriculation",
        description="",
        field_type="registration_number",
        required=True,
        validation_rules=rules or {},
    )
    db.add(field)
    db.flush()
    case = models.Case(
        organization_id=org.id,
        case_type_id=case_type.id,
        external_reference="REG-1",
        title="Test",
        sender_email="a@example.com",
    )
    db.add(case)
    db.flush()
    value = models.ExtractedFieldValue(
        case_id=case.id,
        field_definition_id=field.id,
        display_value=display_value,
        raw_value=display_value,
        confidence=confidence,
        source_type="email",
        extraction_method="llm",
        manually_corrected=manually_corrected,
    )
    db.add(value)
    db.flush()
    validate_case(db, case)
    db.flush()
    result = db.scalar(
        select(models.ValidationResult).where(
            models.ValidationResult.rule_key == "format:registration"
        )
    )
    assert result is not None
    return result, value


def test_case_with_a_valid_siren_passes_and_is_normalized(db: Session) -> None:
    result, value = run_case(db, "732 829 320")
    assert result.result == "pass" and result.severity == "info"
    assert result.explanation == "SIREN valide (clé de contrôle vérifiée)."
    assert result.evidence["kind"] == "siren" and result.evidence["siren"] == SIREN
    assert value.status == "verified"
    assert value.display_value == SIREN
    assert value.normalized_value == {"value": SIREN, "kind": "siren", "siren": SIREN}


def test_case_with_an_unknown_format_gets_a_warning(db: Session) -> None:
    result, value = run_case(db, "FR 789 H")
    assert result.result == "warning" and result.severity == "warning"
    assert result.explanation.startswith("Format non reconnu")
    assert result.evidence["kind"] == "unknown"
    assert value.status == "verified"
    assert value.display_value == "FR789H"
    assert value.confidence == 0.97


def test_case_with_an_unknown_format_and_moderate_confidence_keeps_a_single_warning(
    db: Session,
) -> None:
    result, _ = run_case(db, "BE0403170701", confidence=0.8)
    assert result.result == "warning"
    assert "Confiance modérée" not in result.explanation
    assert result.explanation.endswith("à vérifier.")


def test_case_with_an_unknown_format_and_low_confidence_goes_to_human_review(db: Session) -> None:
    result, value = run_case(db, "BE0403170701", confidence=0.5)
    assert result.result == "human_review"
    assert "Confiance insuffisante (50%, seuil de revue 70%)." in result.explanation
    assert value.status == "verified"


def test_case_with_a_manually_corrected_unknown_format_stays_a_warning(db: Session) -> None:
    result, _ = run_case(db, "BE0403170701", confidence=0.5, manually_corrected=True)
    assert result.result == "warning"
    assert "Confiance" not in result.explanation


@pytest.mark.parametrize(
    ("display_value", "name"),
    [
        ("732 829 321", "SIREN"),
        ("73282932000075", "SIRET"),
        ("FR45732829320", "numéro de TVA français"),
        ("RCS Paris B 732 829 321", "numéro RCS"),
    ],
)
def test_case_with_a_wrong_key_goes_to_human_review_and_marks_the_value_invalid(
    db: Session, display_value: str, name: str
) -> None:
    result, value = run_case(db, display_value)
    assert result.result == "human_review" and result.severity == "warning"
    assert result.explanation == (
        f"Ce numéro a la forme d’un {name} mais sa clé de contrôle est fausse : "
        "un chiffre est probablement erroné."
    )
    assert value.status == "invalid"
    assert value.confidence == 0.49 and result.confidence == 0.49
    assert value.display_value == display_value
    assert value.normalized_value is None


def test_case_with_a_wrong_key_honours_the_configured_failure_level(db: Session) -> None:
    result, value = run_case(db, "732829321", rules={"on_failure": "blocked"})
    assert result.result == "blocked" and result.severity == "critical"
    assert value.status == "invalid"


def test_case_with_a_configured_regex_passes_without_key_check(db: Session) -> None:
    result, value = run_case(db, "123 456 789", rules={"regex": r"\d{9}"})
    assert result.result == "pass"
    assert result.explanation == "Numéro d’immatriculation conforme à la règle configurée."
    assert value.status == "verified" and value.display_value == "123456789"


def test_case_with_a_valid_siren_and_moderate_confidence_still_warns_about_confidence(
    db: Session,
) -> None:
    result, _ = run_case(db, SIREN, confidence=0.8)
    assert result.result == "warning"
    assert result.explanation.endswith("Confiance modérée (80%, seuil élevé 90%).")


# --- Sandbox preview -------------------------------------------------------


class StubProvider:
    def __init__(self, raw_value: str, confidence: float) -> None:
        self.raw_value = raw_value
        self.confidence = confidence

    def extract(
        self, text: str, schema: dict[str, dict[str, str]]
    ) -> tuple[LLMExtraction, dict[str, object]]:
        assert schema["registration"]["type"] == "registration_number"
        return (
            LLMExtraction(
                fields=[
                    LLMField(
                        key="registration",
                        found=True,
                        raw_value=self.raw_value,
                        normalized_value=self.raw_value,
                        confidence=self.confidence,
                        source_excerpt=f"Immatriculation : {self.raw_value}",
                    )
                ]
            ),
            {"provider": "stub", "tokens": 0},
        )


def preview_value(
    raw_value: str, confidence: float, rules: dict[str, Any] | None = None
) -> dict[str, Any]:
    message = EmailMessage()
    message["Subject"] = "Onboarding"
    message["From"] = "nova@example.com"
    message["To"] = "fournisseurs@example.com"
    message.set_content(f"Bonjour,\nImmatriculation : {raw_value}\n")
    field = models.FieldDefinition(
        key="registration",
        label="Immatriculation",
        description="Numéro d’immatriculation",
        field_type="registration_number",
        required=True,
        validation_rules=rules,
    )
    preview = preview_email(
        message.as_bytes(),
        [field],
        maximum_attachment_bytes=1024 * 1024,
        provider=StubProvider(raw_value, confidence),
    )
    assert preview["missing_fields"] == []
    value: dict[str, Any] = preview["values"][0]
    return value


@pytest.mark.parametrize(
    ("raw_value", "confidence", "expected"),
    [
        ("732 829 320", 0.97, "pass"),
        ("732 829 320", 0.85, "pass"),
        ("732 829 320", 0.84, "human_review"),
        ("FR 789 H", 0.97, "warning"),
        ("FR 789 H", 0.85, "warning"),
        ("FR 789 H", 0.84, "human_review"),
        ("732 829 321", 0.97, "human_review"),
        ("732 829 321", 0.5, "human_review"),
        ("12", 0.99, "human_review"),
    ],
)
def test_preview_result_separates_pass_warning_and_human_review(
    raw_value: str, confidence: float, expected: str
) -> None:
    value = preview_value(raw_value, confidence)
    assert value["result"] == expected
    assert value["confidence"] == confidence


def test_preview_shows_the_normalized_number_and_the_verdict_of_the_control() -> None:
    valid = preview_value("732 829 320", 0.97)
    assert valid["normalized_value"] == SIREN
    assert valid["explanation"] == "SIREN valide (clé de contrôle vérifiée)."

    uncertain = preview_value("FR 789 H", 0.97)
    assert uncertain["normalized_value"] == "FR789H"
    assert uncertain["explanation"].endswith("Il peut s’agir d’un numéro étranger : à vérifier.")

    invalid = preview_value("732 829 321", 0.97)
    assert invalid["normalized_value"] == "732 829 321"
    assert invalid["explanation"].startswith("Ce numéro a la forme d’un SIREN")


def test_preview_with_a_configured_regex_passes_without_key_check() -> None:
    value = preview_value("123 456 789", 0.97, {"regex": r"\d{9}"})
    assert value["result"] == "pass"
    assert value["normalized_value"] == "123456789"


def test_a_foreign_number_written_with_slashes_is_kept_as_uncertain() -> None:
    outcome = check("HRB 12345/B")
    assert outcome.valid and outcome.uncertain
    assert outcome.normalized == "HRB12345B"


def test_underscores_are_separators_like_spaces() -> None:
    outcome = check("732_829_320")
    assert outcome.valid and not outcome.uncertain
    assert outcome.evidence == {"kind": "siren", "siren": "732829320"}


@pytest.mark.parametrize("value", ["000000000", "00000000000000"])
def test_a_run_of_zeros_is_not_a_company_number(value: str) -> None:
    assert not check(value).valid


@pytest.mark.parametrize("value", ["FRIO732829320", "FR1A732829320"])
def test_a_vat_key_in_letters_is_not_announced_as_verified(value: str) -> None:
    outcome = check(value)
    assert outcome.valid and outcome.uncertain
    assert "à vérifier" in outcome.explanation
    assert outcome.evidence == {"kind": "vat_fr", "siren": "732829320"}
