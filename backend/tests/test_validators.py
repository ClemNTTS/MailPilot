from datetime import UTC, date, datetime, timedelta

from app.validators import validate_value


def test_phone_is_normalized_to_e164():
    outcome = validate_value("phone", "06 12 34 56 78", {"country": "FR"})
    assert outcome.valid and outcome.normalized == "+33612345678"


def test_dates_apply_future_past_and_age_rules():
    yesterday = (datetime.now(UTC).date() - timedelta(days=1)).isoformat()
    tomorrow = (datetime.now(UTC).date() + timedelta(days=1)).isoformat()
    assert validate_value("date", yesterday, {"must_be_past": True, "max_age_days": 2}).valid
    assert not validate_value("date", tomorrow, {"must_be_past": True}).valid
    assert (
        validate_value("date", tomorrow, {"must_be_future": True}).normalized
        == date.fromisoformat(tomorrow).isoformat()
    )


def test_registration_enum_boolean_and_json_rules_are_deterministic():
    assert (
        validate_value(
            "registration_number", "123 456 789", {"regex": r"^\d{9}$", "country": "FR"}
        ).normalized
        == "123456789"
    )
    assert not validate_value("enum", "bronze", {"allowed_values": ["gold", "silver"]}).valid
    assert validate_value("boolean", "oui").normalized is True
    assert validate_value("json", '{"risk":"low"}').normalized == {"risk": "low"}


def test_registration_number_is_checked_by_its_key_unless_a_regex_is_configured():
    assert validate_value("registration_number", "732 829 320").evidence == {
        "kind": "siren",
        "siren": "732829320",
    }
    wrong = validate_value("registration_number", "123 456 789")
    assert not wrong.valid and "clé de contrôle est fausse" in wrong.explanation
    unknown = validate_value("registration_number", "FR 789 H")
    assert unknown.valid and unknown.uncertain and unknown.normalized == "FR789H"
    configured = validate_value("registration_number", "123 456 789", {"regex": r"\d{9}"})
    assert configured.valid and not configured.uncertain


def test_outcomes_are_certain_by_default():
    assert not validate_value("phone", "06 12 34 56 78", {"country": "FR"}).uncertain
    assert not validate_value("boolean", "peut-être").uncertain


def test_iban_exposes_country_and_mod97_evidence():
    outcome = validate_value("iban", "FR76 3000 6000 0112 3456 7890 189")
    assert outcome.valid and outcome.normalized == "FR7630006000011234567890189"
    assert outcome.evidence == {"iban_country": "FR", "checksum": "MOD-97"}
