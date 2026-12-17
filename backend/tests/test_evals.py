from typing import Any

import pytest
from pydantic import ValidationError

from app.ai import DeterministicProvider
from app.evals import available_datasets, load_dataset, run_evaluation
from app.evals.dataset import EvalDataset
from app.evals.scoring import Outcome, score_field, values_match
from app.schemas import LLMExtraction, LLMField


class OracleProvider:
    """Returns the reference values, optionally corrupted, to exercise the metrics."""

    def __init__(self, dataset: EvalDataset, overrides: dict[str, dict[str, Any]] | None = None):
        self.by_text = {case.text: case for case in dataset.cases}
        self.overrides = overrides or {}

    def extract(
        self, text: str, schema: dict[str, dict[str, str]]
    ) -> tuple[LLMExtraction, dict[str, Any]]:
        case = self.by_text[text]
        fields = []
        for key in schema:
            value = self.overrides.get(case.id, {}).get(key, case.expected[key])
            if isinstance(value, Exception):
                raise value
            fields.append(
                LLMField(key=key, found=value is not None, raw_value=value, confidence=0.95)
            )
        return LLMExtraction(fields=fields), {
            "provider": "oracle",
            "model": "oracle-v1",
            "input_tokens": 100,
            "output_tokens": 20,
            "estimated_cost": 0.001,
            "repaired": False,
        }


@pytest.mark.parametrize(
    ("field_type", "expected", "actual", "matches"),
    [
        ("iban", "FR1420041010050500013M02606", "fr14 2004 1010 0505 0001 3m02 606", True),
        ("iban", "FR1420041010050500013M02606", "FR1420041010050500013M02607", False),
        ("registration_number", "552100554", "552 100 554", True),
        ("registration_number", "73282932000074", "732829320", True),
        ("registration_number", "552100554", "552100555", False),
        ("email", "Compta@Atlas.example", "compta@atlas.example", True),
        ("date", "2026-03-14", "14/03/2026", True),
        ("date", "2026-02-02", "2 février 2026", True),
        ("date", "2026-02-02", "3 février 2026", False),
        ("date", "2026-05-09", "09.05.26", True),
        ("decimal", "2450.00", "2 450,00 €", True),
        ("decimal", "18700.50", "18.700,50 EUR", True),
        ("decimal", "640", "460", False),
        ("text", "Boréal Ingénierie", "société BOREAL INGENIERIE", True),
        ("text", "Atlas Logistique SAS", "ACME Holding Ltd", False),
    ],
)
def test_values_match_tolerates_formatting_only(
    field_type: str, expected: str, actual: str, matches: bool
) -> None:
    assert values_match(field_type, expected, actual) is matches


def test_score_field_distinguishes_the_five_outcomes() -> None:
    found = LLMField(key="iban", found=True, raw_value="FR1420041010050500013M02606", confidence=1)
    other = LLMField(key="iban", found=True, raw_value="DE89370400440532013000", confidence=1)
    nothing = LLMField(key="iban", found=False, confidence=0)
    reference = "FR14 2004 1010 0505 0001 3M02 606"
    assert score_field("iban", reference, found) is Outcome.CORRECT
    assert score_field("iban", reference, other) is Outcome.WRONG
    assert score_field("iban", reference, nothing) is Outcome.MISSED
    assert score_field("iban", reference, None) is Outcome.MISSED
    assert score_field("iban", None, other) is Outcome.HALLUCINATED
    assert score_field("iban", None, nothing) is Outcome.ABSENT_OK


def test_normalized_value_is_accepted_when_raw_value_differs() -> None:
    prediction = LLMField(
        key="incident_date",
        found=True,
        raw_value="hier matin",
        normalized_value="2026-03-14",
        confidence=0.8,
    )
    assert score_field("date", "2026-03-14", prediction) is Outcome.CORRECT


@pytest.mark.parametrize("name", available_datasets())
def test_embedded_datasets_are_valid_and_solvable(name: str) -> None:
    dataset = load_dataset(name)
    report = run_evaluation(dataset, OracleProvider(dataset))
    assert report.overall.f1 == 1 and report.case_exact_match_rate == 1
    assert report.hallucination_rate == 0 and report.auto_acceptance.error_rate == 0
    assert report.usage.input_tokens == 100 * len(dataset.cases)


def test_dataset_rejects_fields_unknown_to_the_case_type() -> None:
    with pytest.raises(ValidationError):
        EvalDataset.model_validate(
            {
                "name": "broken",
                "case_type": "supplier_onboarding",
                "cases": [{"id": "a", "title": "a", "text": "x", "expected": {"iban": None}}],
            }
        )


def test_report_counts_errors_hallucinations_and_provider_failures() -> None:
    dataset = load_dataset("supplier_onboarding")
    report = run_evaluation(
        dataset,
        OracleProvider(
            dataset,
            {
                "sup-01-labelled-complete": {"iban": "DE89370400440532013000"},
                "sup-03-missing-rib": {"iban": "FR1420041010050500013M02606"},
                "sup-02-prose-complete": {"iban": RuntimeError("provider down")},
            },
        ),
    )
    iban = report.by_field["iban"]
    assert (iban.wrong, iban.hallucinated, iban.missed) == (1, 1, 1)
    assert report.usage.failed_cases == 1
    assert report.overall.missed == 5  # every field of the failed case
    # The oracle announces 0.95 everywhere: both bad values would skip human review.
    assert report.auto_acceptance.accepted_wrong == 2
    assert report.calibration.expected_calibration_error > 0
    failed = next(case for case in report.cases if case.id == "sup-02-prose-complete")
    assert failed.error and "provider down" in failed.error and not failed.exact_match


def test_deterministic_baseline_stays_above_its_floor() -> None:
    report = run_evaluation(load_dataset("supplier_onboarding"), DeterministicProvider())
    assert report.overall.f1 >= 0.65
    assert report.by_tag["labelled"].f1 > report.by_tag["prose"].f1
