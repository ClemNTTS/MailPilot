"""Measure document classification and procedure conclusions on their reference sets.

Usage:
    uv run python scripts/run_task_evals.py
    uv run python scripts/run_task_evals.py --task classification --provider ollama --failures
    uv run python scripts/run_task_evals.py --task conclusions --min-accuracy 0.6

Without a model (``--provider deterministic``) the keyword rules and the fixed template
are measured: that is the baseline a model has to beat.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import settings  # noqa: E402
from app.evals.tasks import (  # noqa: E402
    ClassificationReport,
    ConclusionReport,
    run_classification,
    run_conclusions,
)
from app.llm import MistralChat, OllamaChat, StructuredChat  # noqa: E402

MODEL_METHODS = {"llm", "llm_ungrounded"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Évalue la classification et les conclusions")
    parser.add_argument(
        "--task", choices=["classification", "conclusions"], action="append", help="Répétable."
    )
    parser.add_argument(
        "--provider", choices=["deterministic", "mistral", "ollama"], default="deterministic"
    )
    parser.add_argument("--model", help="Remplace le modèle configuré (Ollama uniquement).")
    parser.add_argument("--ollama-url", default="http://localhost:11434")
    parser.add_argument("--output", type=Path, help="Écrit le rapport JSON complet.")
    parser.add_argument(
        "--min-accuracy", type=float, help="Échoue si une exactitude passe dessous."
    )
    parser.add_argument("--failures", action="store_true", help="Détaille les cas en échec.")
    return parser.parse_args()


def build_chat(args: argparse.Namespace) -> StructuredChat | None:
    if args.provider == "ollama":
        return OllamaChat(base_url=args.ollama_url, model=args.model)
    if args.provider == "mistral":
        if not settings.mistral_api_key:
            sys.exit("MISTRAL_API_KEY est requise pour --provider mistral.")
        return MistralChat()
    return None


def percent(value: float) -> str:
    return f"{value * 100:5.1f} %"


def print_classification(report: ClassificationReport, failures: bool) -> None:
    print(f"\n=== {report.dataset} v{report.dataset_version} — {report.cases_count} documents")
    print(
        f"Exactitude {percent(report.accuracy)}   Erreurs confiantes {report.confident_errors}   "
        f"Latence p50 {report.latency_p50_ms:.0f} ms   Méthodes {report.methods}"
    )
    for label, quality in report.by_class.items():
        print(
            f"  {label:<22} P {percent(quality.precision)}  R {percent(quality.recall)}  "
            f"(n={quality.support})"
        )
    print("Par étiquette : " + "  ".join(f"{k} {percent(v)}" for k, v in report.by_tag.items()))
    if failures:
        for case in report.cases:
            if not case.correct:
                print(
                    f"  {case.id} attendu={case.expected} obtenu={case.predicted} "
                    f"confiance={case.confidence:.2f} [{case.method}]"
                )


def print_conclusions(report: ConclusionReport, failures: bool) -> None:
    print(f"\n=== {report.dataset} v{report.dataset_version} — {report.cases_count} alertes")
    print(
        f"Exactitude {percent(report.accuracy)}   "
        f"Passage attendu retrouvé {percent(report.retrieval_hit_rate)}"
    )
    print(
        f"Conclusions sans source {percent(report.unsupported_rate)}   "
        f"Silences à tort {percent(report.missed_rate)}   "
        f"Mauvais passage {percent(report.wrong_source_rate)}"
    )
    print(
        f"Citations introuvables écartées {report.ungrounded}   "
        f"Règle attendue énoncée {percent(report.mention_rate)}   "
        f"Latence p50 {report.latency_p50_ms:.0f} ms   Méthodes {report.methods}"
    )
    if failures:
        for case in report.cases:
            if not case.correct or not case.mentions_expected:
                print(
                    f"  {case.id} attendu={case.expected_source} cité={case.cited_source} "
                    f"candidats={case.retrieved} [{case.method}]\n      {case.conclusion}"
                )


def main() -> int:
    args = parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    chat = build_chat(args)
    tasks = args.task or ["classification", "conclusions"]
    reports: list[ClassificationReport | ConclusionReport] = []
    for task in tasks:
        report = run_classification(chat) if task == "classification" else run_conclusions(chat)
        if chat is not None and not MODEL_METHODS & set(report.methods):
            # Every call fell back to the rules: publishing a score would credit the model.
            print(f"Aucun appel au modèle n'a abouti pour « {task} », aucun score n'est publié.")
            return 2
        reports.append(report)
        if isinstance(report, ClassificationReport):
            print_classification(report, args.failures)
        else:
            print_conclusions(report, args.failures)
    if args.output:
        args.output.write_text(
            json.dumps([report.model_dump(mode="json") for report in reports], ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"\nRapport écrit : {args.output}")
    failed = False
    for report in reports:
        if args.min_accuracy is not None and report.accuracy < args.min_accuracy:
            print(f"ÉCHEC {report.dataset} : exactitude {report.accuracy} < {args.min_accuracy}")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
