"""Inject the six supplier scenarios into a development stack and check their outcome.

Usage:
    uv run python scripts/run_demo.py
    uv run python scripts/run_demo.py --local-mailpit --run-id recette
    uv run python scripts/run_demo.py --no-verify   # with a model: outcomes may differ
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.demo.loader import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main(defaults={"verify": True}))
