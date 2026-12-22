"""Every error the API words in French has its English wording on the screens' side."""

import ast
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
ENGLISH = ROOT / "frontend" / "messages" / "errors.en.json"


def worded() -> dict[str, set[str | None]]:
    """Each error code raised in the application, with its sentences (None: composed)."""
    found: dict[str, set[str | None]] = {}
    for path in (ROOT / "backend" / "app").rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call) or len(node.args) < 2:
                continue
            if getattr(node.func, "id", getattr(node.func, "attr", "")) != "error":
                continue
            code, message = node.args[0], node.args[1]
            if isinstance(code, ast.Constant) and isinstance(code.value, str):
                fixed = isinstance(message, ast.Constant) and isinstance(message.value, str)
                found.setdefault(code.value, set()).add(message.value if fixed else None)
    return found


@pytest.mark.skipif(not ENGLISH.exists(), reason="the screens are not in this checkout")
def test_every_error_has_its_english_wording() -> None:
    english = json.loads(ENGLISH.read_text(encoding="utf-8"))
    missing = []
    for code, sentences in worded().items():
        for sentence in sentences:
            # A composed sentence, or the only one of its code, is worded by the code.
            exact = sentence is not None and f"{code}|{sentence}" in english
            if not exact and code not in english:
                missing.append(f"{code}: {sentence or '(composed)'}")
    assert not missing, "No English wording for:\n" + "\n".join(sorted(missing))


@pytest.mark.skipif(not ENGLISH.exists(), reason="the screens are not in this checkout")
def test_no_english_wording_is_left_for_an_error_that_is_gone() -> None:
    english = json.loads(ENGLISH.read_text(encoding="utf-8"))
    known = worded()
    stale = []
    for key in english:
        code, _, sentence = key.partition("|")
        if code == "validation_error":
            continue
        if code not in known or (sentence and sentence not in known[code]):
            stale.append(key)
    assert not stale, "English wording without a matching error:\n" + "\n".join(sorted(stale))
