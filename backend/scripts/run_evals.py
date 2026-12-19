"""Measure extraction quality on the reference datasets.

Usage:
    uv run python scripts/run_evals.py
    uv run python scripts/run_evals.py --provider ollama --model qwen2.5:7b
    GEMINI_API_KEY=… uv run python scripts/run_evals.py --provider gemini --model gemini-2.5-flash
    uv run python scripts/run_evals.py --provider custom --base-url http://host:8000/v1 --model m
    uv run python scripts/run_evals.py --organization demo   # the engine saved in the app
    uv run python scripts/run_evals.py --min-f1 0.6 --max-auto-error 0.05 --output report.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ai import DeterministicProvider, ExtractionProvider, real_provider  # noqa: E402
from app.evals import engines  # noqa: E402
from app.evals import EvalReport, available_datasets, load_dataset, run_evaluation  # noqa: E402
from app.evals.scoring import Outcome  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Évalue l'extraction MailPilot")
    engines.add_arguments(parser)
    parser.add_argument(
        "--dataset",
        action="append",
        help="Nom ou chemin d'un jeu. Répétable. Par défaut : tous les jeux embarqués.",
    )
    parser.add_argument("--output", type=Path, help="Écrit le rapport JSON complet.")
    parser.add_argument("--min-f1", type=float, help="Échoue si le F1 global passe dessous.")
    parser.add_argument(
        "--max-auto-error",
        type=float,
        help="Échoue si le taux d'erreur des valeurs auto-acceptées passe au-dessus.",
    )
    parser.add_argument("--failures", action="store_true", help="Détaille les champs en échec.")
    return parser.parse_args()


def build_provider(args: argparse.Namespace) -> ExtractionProvider:
    try:
        config = engines.resolve(args)
    except engines.EngineError as error:
        sys.exit(str(error))
    return engines.paced(real_provider(config) or DeterministicProvider(), args)


def percent(value: float) -> str:
    return f"{value * 100:5.1f} %"


def print_report(report: EvalReport, failures: bool) -> None:
    overall, auto, usage = report.overall, report.auto_acceptance, report.usage
    print(f"\n=== {report.dataset} v{report.dataset_version} — {report.provider} / {report.model}")
    print(f"Cas : {report.cases_count}   Valeurs de référence : {overall.support}")
    print(
        f"Précision {percent(overall.precision)}   Rappel {percent(overall.recall)}   "
        f"F1 {percent(overall.f1)}"
    )
    print(
        f"Dossiers sans aucune erreur {percent(report.case_exact_match_rate)}   "
        f"Valeurs inventées {percent(report.hallucination_rate)}"
    )
    print(
        f"Auto-acceptation (confiance ≥ {auto.threshold}) : {auto.accepted} valeurs, "
        f"{auto.accepted_wrong} fausses ({percent(auto.error_rate)}), "
        f"couverture {percent(auto.coverage)}"
    )
    print(f"Erreur de calibration (ECE) : {report.calibration.expected_calibration_error:.3f}")
    print(
        f"Coût {usage.estimated_cost:.4f} $ ({usage.cost_per_case:.5f} $/cas)   "
        f"Latence p50 {usage.latency_p50_ms:.0f} ms, p95 {usage.latency_p95_ms:.0f} ms   "
        f"Réparations {usage.repaired_outputs}   Échecs {usage.failed_cases}"
    )
    print("\nPar champ :")
    for key, quality in report.by_field.items():
        print(
            f"  {key:<22} P {percent(quality.precision)}  R {percent(quality.recall)}  "
            f"F1 {percent(quality.f1)}  inventées {quality.hallucinated}"
        )
    print("\nPar étiquette :")
    for key, quality in report.by_tag.items():
        print(f"  {key:<22} F1 {percent(quality.f1)}  (n={quality.support})")
    if failures:
        print("\nÉchecs :")
        for case in report.cases:
            if case.error:
                print(f"  {case.id} : {case.error}")
            for item in case.fields:
                if item.outcome not in {Outcome.CORRECT, Outcome.ABSENT_OK}:
                    print(
                        f"  {case.id} · {item.key} [{item.outcome}] "
                        f"attendu={item.expected!r} obtenu={item.predicted!r} "
                        f"confiance={item.confidence:.2f}"
                    )


def main() -> int:
    args = parse_args()
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    provider = build_provider(args)
    reports = [
        run_evaluation(load_dataset(name), provider)
        for name in (args.dataset or available_datasets())
    ]
    unusable = [report for report in reports if report.usage.failed_cases == report.cases_count]
    if unusable:
        # A run where the provider never answered measures nothing: do not print it as a score.
        first_error = next(case.error for case in unusable[0].cases if case.error)
        print(f"Aucun appel fournisseur n'a abouti, aucun score n'est publié.\n{first_error}")
        return 2
    for report in reports:
        print_report(report, args.failures)
    incomplete = [report for report in reports if report.usage.failed_cases]
    for report in incomplete:
        # An unanswered case scores as "nothing found": the figures above understate the model.
        print(
            f"\nATTENTION {report.dataset} : {report.usage.failed_cases} cas sur "
            f"{report.cases_count} sans réponse du fournisseur. Les scores ne sont pas "
            "représentatifs ; relancez avec --requests-per-minute ou --failures pour la cause."
        )
    if args.output:
        args.output.write_text(
            json.dumps([report.model_dump(mode="json") for report in reports], ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"\nRapport écrit : {args.output}")

    failed = False
    for report in reports:
        if args.min_f1 is not None and report.overall.f1 < args.min_f1:
            print(f"ÉCHEC {report.dataset} : F1 {report.overall.f1} < {args.min_f1}")
            failed = True
        if (
            args.max_auto_error is not None
            and report.auto_acceptance.error_rate > args.max_auto_error
        ):
            print(
                f"ÉCHEC {report.dataset} : erreur auto-acceptée "
                f"{report.auto_acceptance.error_rate} > {args.max_auto_error}"
            )
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
