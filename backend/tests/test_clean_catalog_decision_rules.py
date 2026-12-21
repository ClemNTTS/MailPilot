"""Installed catalogue case types must be savable again after the upgrade."""

import importlib.util
from pathlib import Path

MIGRATION = (
    Path(__file__).parents[1] / "alembic" / "versions" / "0042_clean_catalog_decision_rules.py"
)
spec = importlib.util.spec_from_file_location("migration_0042", MIGRATION)
assert spec and spec.loader
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def test_catalogue_notes_are_removed_and_real_rules_kept() -> None:
    rules = {
        "minimum_completeness": 80,
        "expected_documents": ["RIB"],
        "catalog": {"key": "supplier_onboarding", "version": 1},
    }
    assert migration.cleaned(rules) == {"minimum_completeness": 80}


def test_clean_rules_are_left_untouched() -> None:
    assert migration.cleaned({"minimum_completeness": 80, "rule_outcomes": {}}) is None
    assert migration.cleaned({}) is None
    assert migration.cleaned(None) is None


def test_rules_stored_as_text_are_read() -> None:
    assert migration.cleaned('{"demo_scenarios": [], "review_risk": "high"}') == {
        "review_risk": "high"
    }
    assert migration.cleaned("not json") is None
