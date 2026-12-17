"""Evaluations of the two AI steps that are not field extraction.

- document classification: is the attachment given the right type?
- procedure conclusions: is the right passage cited, and is silence kept when no
  procedure covers the alert?
"""

import json
import statistics
import time
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from pydantic import BaseModel, Field

from ..classification import DOCUMENT_TYPES, classify_document
from ..llm import StructuredChat
from ..procedure_conclusions import conclude
from ..rag import rank_chunks

TASK_DATA = Path(__file__).parent / "task_data"
CANDIDATES = 2  # same number of passages the pipeline hands to the model


def _load(name: str) -> dict[str, Any]:
    data = json.loads((TASK_DATA / f"{name}.json").read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Jeu invalide : {name}")
    return data


def _p50(durations: list[float]) -> float:
    return round(statistics.median(durations), 1) if durations else 0.0


class ClassQuality(BaseModel):
    support: int
    predicted: int
    correct: int
    precision: float
    recall: float


class ClassificationCase(BaseModel):
    id: str
    tags: list[str]
    expected: str
    predicted: str
    confidence: float
    method: str
    correct: bool


class ClassificationReport(BaseModel):
    dataset: str
    dataset_version: int
    cases_count: int
    accuracy: float
    by_class: dict[str, ClassQuality]
    by_tag: dict[str, float]
    methods: dict[str, int]
    confident_errors: int = Field(description="Wrong answers announced with confidence >= 0.8")
    latency_p50_ms: float
    cases: list[ClassificationCase]


def run_classification(chat: StructuredChat | None) -> ClassificationReport:
    data = _load("document_types")
    unknown = {case["expected"] for case in data["cases"]} - set(DOCUMENT_TYPES)
    if unknown:
        raise ValueError(f"Types attendus inconnus : {sorted(unknown)}")
    cases: list[ClassificationCase] = []
    durations: list[float] = []
    for case in data["cases"]:
        started = time.perf_counter()
        result = classify_document(case["filename"], case["text"], chat)
        durations.append((time.perf_counter() - started) * 1000)
        cases.append(
            ClassificationCase(
                id=case["id"],
                tags=case.get("tags", []),
                expected=case["expected"],
                predicted=result.document_type,
                confidence=result.confidence,
                method=result.method,
                correct=result.document_type == case["expected"],
            )
        )
    by_class = {}
    for label in sorted({case.expected for case in cases} | {case.predicted for case in cases}):
        support = sum(case.expected == label for case in cases)
        predicted = sum(case.predicted == label for case in cases)
        correct = sum(case.correct and case.expected == label for case in cases)
        by_class[label] = ClassQuality(
            support=support,
            predicted=predicted,
            correct=correct,
            precision=round(correct / predicted, 4) if predicted else 0.0,
            recall=round(correct / support, 4) if support else 0.0,
        )
    tags = sorted({tag for case in cases for tag in case.tags})
    return ClassificationReport(
        dataset=data["name"],
        dataset_version=data["version"],
        cases_count=len(cases),
        accuracy=round(sum(case.correct for case in cases) / len(cases), 4),
        by_class=by_class,
        by_tag={
            tag: round(
                sum(case.correct for case in cases if tag in case.tags)
                / sum(tag in case.tags for case in cases),
                4,
            )
            for tag in tags
        },
        methods=dict(Counter(case.method for case in cases)),
        confident_errors=sum(not case.correct and case.confidence >= 0.8 for case in cases),
        latency_p50_ms=_p50(durations),
        cases=cases,
    )


class ConclusionCase(BaseModel):
    id: str
    tags: list[str]
    expected_source: str | None
    retrieved: list[str]
    covered: bool
    cited_source: str | None
    method: str
    conclusion: str
    mentions_expected: bool
    correct: bool


class ConclusionReport(BaseModel):
    dataset: str
    dataset_version: int
    cases_count: int
    accuracy: float = Field(description="Right passage cited, or silence kept when none applies")
    retrieval_hit_rate: float = Field(description="Expected passage among the candidates")
    unsupported_rate: float = Field(description="Concluded although no procedure covers it")
    missed_rate: float = Field(description="Stayed silent although the passage was retrieved")
    wrong_source_rate: float
    ungrounded: int = Field(description="Conclusions discarded because the quote was not found")
    mention_rate: float = Field(description="Correct conclusions that state the expected rule")
    methods: dict[str, int]
    latency_p50_ms: float
    cases: list[ConclusionCase]


def _rate(count: int, total: int) -> float:
    return round(count / total, 4) if total else 0.0


def run_conclusions(chat: StructuredChat | None) -> ConclusionReport:
    """Retrieval is lexical here: the evaluation needs no embedding service or database."""
    data = _load("procedure_conclusions")
    corpus = [SimpleNamespace(id=item["id"], content=item["text"]) for item in data["corpus"]]
    cases: list[ConclusionCase] = []
    durations: list[float] = []
    for case in data["cases"]:
        query = f"{case['title']}. {case['explanation']}"
        hits = [hit.item for hit in rank_chunks(query, corpus, limit=CANDIDATES)]  # type: ignore[arg-type]
        started = time.perf_counter()
        result = conclude(case["title"], case["explanation"], [hit.content for hit in hits], chat)
        durations.append((time.perf_counter() - started) * 1000)
        # The template cites every candidate without choosing: credit it with the first one.
        cited = None
        if result.covered and hits:
            cited = hits[result.source if result.source is not None else 0].id
        expected = case["expected_source"]
        folded = result.text.casefold()
        cases.append(
            ConclusionCase(
                id=case["id"],
                tags=case.get("tags", []),
                expected_source=expected,
                retrieved=[hit.id for hit in hits],
                covered=result.covered,
                cited_source=cited,
                method=result.method,
                conclusion=result.text,
                mentions_expected=all(term.casefold() in folded for term in case["must_mention"]),
                correct=cited == expected,
            )
        )
    answerable = [case for case in cases if case.expected_source]
    unanswerable = [case for case in cases if not case.expected_source]
    retrieved = [case for case in answerable if case.expected_source in case.retrieved]
    right = [case for case in answerable if case.correct]
    return ConclusionReport(
        dataset=data["name"],
        dataset_version=data["version"],
        cases_count=len(cases),
        accuracy=_rate(sum(case.correct for case in cases), len(cases)),
        retrieval_hit_rate=_rate(len(retrieved), len(answerable)),
        unsupported_rate=_rate(sum(case.covered for case in unanswerable), len(unanswerable)),
        missed_rate=_rate(sum(not case.covered for case in retrieved), len(retrieved)),
        wrong_source_rate=_rate(
            sum(case.covered and not case.correct for case in answerable), len(answerable)
        ),
        ungrounded=sum(case.method == "llm_ungrounded" for case in cases),
        mention_rate=_rate(sum(case.mentions_expected for case in right), len(right)),
        methods=dict(Counter(case.method for case in cases)),
        latency_p50_ms=_p50(durations),
        cases=cases,
    )
