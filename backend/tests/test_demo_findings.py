"""Defects found while testing a fresh install in the browser."""

from types import SimpleNamespace

from app.exceptions.service import _validation_priority
from app.metrics.router import _cost_known


def _validation(result: str) -> SimpleNamespace:
    return SimpleNamespace(result=result)


def test_manipulation_attempt_is_never_routine() -> None:
    assert _validation_priority(_validation("warning"), "prompt_injection") == "high"


def test_blocked_control_stays_urgent() -> None:
    assert _validation_priority(_validation("blocked"), "prompt_injection") == "urgent"


def test_other_alerts_keep_normal_priority() -> None:
    assert _validation_priority(_validation("warning"), "low_confidence") == "normal"


def _step(tokens: int, cost: float, known: bool | None = None) -> SimpleNamespace:
    metrics: dict[str, object] = {"tokens": tokens}
    if known is not None:
        metrics["cost_known"] = known
    return SimpleNamespace(metrics=metrics, ai_cost=cost)


def test_cost_is_unknown_when_an_engine_has_no_price() -> None:
    assert not _cost_known([_step(1200, 0.0, known=False)])


def test_cost_is_known_without_any_ai_call() -> None:
    assert _cost_known([_step(0, 0.0), SimpleNamespace(metrics=None, ai_cost=None)])


def test_cost_is_known_for_a_priced_engine() -> None:
    assert _cost_known([_step(1200, 0.0004, known=True)])


def test_tokens_without_cost_or_flag_are_not_shown_as_free() -> None:
    assert not _cost_known([_step(1200, 0.0)])


def test_one_unpriced_step_makes_the_total_unknown() -> None:
    assert not _cost_known([_step(900, 0.0003, known=True), _step(300, 0.0, known=False)])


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
