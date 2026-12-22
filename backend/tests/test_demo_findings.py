"""Defects found while testing a fresh install in the browser."""

from types import SimpleNamespace

from app.exceptions.service import _validation_priority


def _validation(result: str) -> SimpleNamespace:
    return SimpleNamespace(result=result)


def test_manipulation_attempt_is_never_routine() -> None:
    assert _validation_priority(_validation("warning"), "prompt_injection") == "high"


def test_blocked_control_stays_urgent() -> None:
    assert _validation_priority(_validation("blocked"), "prompt_injection") == "urgent"


def test_other_alerts_keep_normal_priority() -> None:
    assert _validation_priority(_validation("warning"), "low_confidence") == "normal"


def test_a_setting_cannot_soften_a_security_control() -> None:
    import pytest
    from pydantic import ValidationError

    from app.schemas import CaseTypeIn, is_security_rule

    assert is_security_rule("malware_detected")
    assert is_security_rule("security:prompt_injection")
    assert not is_security_rule("rib_holder_company_match")
    with pytest.raises(ValidationError, match="sécurité"):
        CaseTypeIn(name="Type", decision_rules={"rule_outcomes": {"malware_detected": "pass"}})
    CaseTypeIn(name="Type", decision_rules={"rule_outcomes": {"required_fields": "warning"}})
