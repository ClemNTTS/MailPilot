"""Run an extraction provider over a reference dataset and aggregate quality metrics."""

import math
import time
from collections import Counter, defaultdict
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel

from ..ai import ExtractionProvider
from ..schemas import LLMField
from .dataset import EvalDataset
from .scoring import Outcome, score_field

CALIBRATION_BINS = 5


class FieldResult(BaseModel):
    key: str
    expected: str | None
    predicted: str | None
    confidence: float
    outcome: Outcome


class CaseResult(BaseModel):
    id: str
    title: str
    tags: list[str]
    exact_match: bool
    duration_ms: float
    error: str | None = None
    fields: list[FieldResult]


class Quality(BaseModel):
    support: int  # reference values that exist
    correct: int
    wrong: int
    missed: int
    hallucinated: int
    precision: float
    recall: float
    f1: float


class CalibrationBin(BaseModel):
    lower: float
    upper: float
    count: int
    mean_confidence: float
    accuracy: float


class Calibration(BaseModel):
    """How far the confidence announced by the provider is from its observed accuracy."""

    predictions: int
    expected_calibration_error: float
    bins: list[CalibrationBin]


class AutoAcceptance(BaseModel):
    """What would happen if every value above the automatic threshold skipped human review."""

    threshold: float
    accepted: int
    accepted_wrong: int
    error_rate: float
    coverage: float  # share of produced values that clear the threshold


class Usage(BaseModel):
    input_tokens: int
    output_tokens: int
    estimated_cost: float
    cost_per_case: float
    latency_p50_ms: float
    latency_p95_ms: float
    repaired_outputs: int
    failed_cases: int


class EvalReport(BaseModel):
    dataset: str
    dataset_version: int
    case_type: str
    provider: str
    model: str
    started_at: datetime
    cases_count: int
    overall: Quality
    case_exact_match_rate: float
    hallucination_rate: float  # produced values among fields that have no reference value
    auto_acceptance: AutoAcceptance
    calibration: Calibration
    usage: Usage
    by_field: dict[str, Quality]
    by_tag: dict[str, Quality]
    cases: list[CaseResult]


def _ratio(numerator: float, denominator: float) -> float:
    return round(numerator / denominator, 4) if denominator else 0.0


def _quality(outcomes: list[Outcome]) -> Quality:
    counts = Counter(outcomes)
    correct, wrong = counts[Outcome.CORRECT], counts[Outcome.WRONG]
    missed, hallucinated = counts[Outcome.MISSED], counts[Outcome.HALLUCINATED]
    precision = _ratio(correct, correct + wrong + hallucinated)
    recall = _ratio(correct, correct + wrong + missed)
    return Quality(
        support=correct + wrong + missed,
        correct=correct,
        wrong=wrong,
        missed=missed,
        hallucinated=hallucinated,
        precision=precision,
        recall=recall,
        f1=_ratio(2 * precision * recall, precision + recall),
    )


def _percentile(values: list[float], share: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return round(ordered[min(len(ordered) - 1, math.ceil(share * len(ordered)) - 1)], 3)


def _calibration(produced: list[FieldResult]) -> Calibration:
    bins = []
    weighted_gap = 0.0
    for index in range(CALIBRATION_BINS):
        lower, upper = index / CALIBRATION_BINS, (index + 1) / CALIBRATION_BINS
        members = [
            item
            for item in produced
            if lower <= item.confidence < upper
            or (index == CALIBRATION_BINS - 1 and item.confidence == 1)
        ]
        if not members:
            continue
        mean_confidence = sum(item.confidence for item in members) / len(members)
        accuracy = sum(item.outcome is Outcome.CORRECT for item in members) / len(members)
        weighted_gap += abs(mean_confidence - accuracy) * len(members)
        bins.append(
            CalibrationBin(
                lower=lower,
                upper=upper,
                count=len(members),
                mean_confidence=round(mean_confidence, 4),
                accuracy=round(accuracy, 4),
            )
        )
    return Calibration(
        predictions=len(produced),
        expected_calibration_error=_ratio(weighted_gap, len(produced)),
        bins=bins,
    )


def _displayed(prediction: LLMField | None) -> str | None:
    if prediction is None or not prediction.found:
        return None
    value = prediction.raw_value if prediction.raw_value else prediction.normalized_value
    return None if value is None else str(value)


def run_evaluation(dataset: EvalDataset, provider: ExtractionProvider) -> EvalReport:
    started_at = datetime.now(UTC)
    schema = dataset.schema_for_provider()
    field_types = dataset.field_types()
    threshold = dataset.automatic_threshold()

    case_results: list[CaseResult] = []
    durations: list[float] = []
    metrics_total: dict[str, float] = defaultdict(float)
    provider_name, model = "unknown", "unknown"
    repaired = 0

    for case in dataset.cases:
        started = time.perf_counter()
        error: str | None = None
        predictions: dict[str, LLMField] = {}
        try:
            extraction, metrics = provider.extract(case.text, schema)
            predictions = {item.key: item for item in extraction.fields}
            provider_name = str(metrics.get("provider", provider_name))
            model = str(metrics.get("model", model))
            repaired += bool(metrics.get("repaired"))
            for key in ("input_tokens", "output_tokens", "estimated_cost"):
                metrics_total[key] += float(metrics.get(key, 0) or 0)
        except Exception as exc:  # noqa: BLE001 - a failing case must not abort the run
            error = f"{type(exc).__name__}: {exc}"[:500]
        duration = round((time.perf_counter() - started) * 1000, 3)
        durations.append(duration)

        fields = []
        for key, expected in case.expected.items():
            prediction = predictions.get(key)
            fields.append(
                FieldResult(
                    key=key,
                    expected=expected,
                    predicted=_displayed(prediction),
                    confidence=prediction.confidence if prediction and prediction.found else 0.0,
                    outcome=score_field(field_types[key], expected, prediction),
                )
            )
        case_results.append(
            CaseResult(
                id=case.id,
                title=case.title,
                tags=case.tags,
                exact_match=all(
                    item.outcome in {Outcome.CORRECT, Outcome.ABSENT_OK} for item in fields
                ),
                duration_ms=duration,
                error=error,
                fields=fields,
            )
        )

    all_fields = [item for result in case_results for item in result.fields]
    produced = [
        item
        for item in all_fields
        if item.outcome in {Outcome.CORRECT, Outcome.WRONG, Outcome.HALLUCINATED}
    ]
    accepted = [item for item in produced if item.confidence >= threshold]
    accepted_wrong = sum(item.outcome is not Outcome.CORRECT for item in accepted)
    absent = [item for item in all_fields if item.expected is None]

    by_field: dict[str, list[Outcome]] = defaultdict(list)
    by_tag: dict[str, list[Outcome]] = defaultdict(list)
    for result in case_results:
        for item in result.fields:
            by_field[item.key].append(item.outcome)
            for tag in result.tags:
                by_tag[tag].append(item.outcome)

    failed = sum(result.error is not None for result in case_results)
    usage: dict[str, Any] = {
        "input_tokens": int(metrics_total["input_tokens"]),
        "output_tokens": int(metrics_total["output_tokens"]),
        "estimated_cost": round(metrics_total["estimated_cost"], 6),
        "cost_per_case": round(metrics_total["estimated_cost"] / len(case_results), 6),
        "latency_p50_ms": _percentile(durations, 0.5),
        "latency_p95_ms": _percentile(durations, 0.95),
        "repaired_outputs": repaired,
        "failed_cases": failed,
    }
    return EvalReport(
        dataset=dataset.name,
        dataset_version=dataset.version,
        case_type=dataset.case_type,
        provider=provider_name,
        model=model,
        started_at=started_at,
        cases_count=len(case_results),
        overall=_quality([item.outcome for item in all_fields]),
        case_exact_match_rate=_ratio(
            sum(result.exact_match for result in case_results), len(case_results)
        ),
        hallucination_rate=_ratio(
            sum(item.outcome is Outcome.HALLUCINATED for item in absent), len(absent)
        ),
        auto_acceptance=AutoAcceptance(
            threshold=threshold,
            accepted=len(accepted),
            accepted_wrong=accepted_wrong,
            error_rate=_ratio(accepted_wrong, len(accepted)),
            coverage=_ratio(len(accepted), len(produced)),
        ),
        calibration=_calibration(produced),
        usage=Usage(**usage),
        by_field={key: _quality(values) for key, values in sorted(by_field.items())},
        by_tag={key: _quality(values) for key, values in sorted(by_tag.items())},
        cases=case_results,
    )
