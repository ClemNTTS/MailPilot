"""Offline evaluation of structured extraction against hand-labelled reference cases."""

from .dataset import EvalCase, EvalDataset, available_datasets, load_dataset
from .runner import EvalReport, run_evaluation
from .scoring import Outcome, score_field

__all__ = [
    "EvalCase",
    "EvalDataset",
    "EvalReport",
    "Outcome",
    "available_datasets",
    "load_dataset",
    "run_evaluation",
    "score_field",
]
