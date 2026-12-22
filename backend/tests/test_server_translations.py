"""Every sentence the server writes for the screens has its English wording.

The screens look a French sentence up to say it in English, as gettext does: the sentence
is the key. A sentence added or reworded here without its English would stay French in an
English screen, so this test finds the sentences in the code and checks each of them.
"""

import ast
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
APP = ROOT / "backend" / "app"
ENGLISH = ROOT / "frontend" / "messages" / "server.en.json"
# Sentences that are not for the screens: sent to a sender, given to a model, kept as the
# organisation's own data, or never shown. Each with the reason it is left in French.
LEFT_ALONE = Path(__file__).with_name("sentences_not_translated.json")

FRENCH = re.compile(
    r"[éèêàçùôîûÉÀ’«»]|\b(le|la|les|des|une|est|pour|avec|dossier|aucune?|votre|non|de|du|en|et|ou"
    r"|sans|sur|valide|invalides?|manquante?s?|absente?|insuffisante?|adresse|compte|ouvrir"
    r"|documents?|informations?|doublon|traitement|jours|analyse|lien|autre|connexion|erreur"
    r"|champs?|valeur)\b",
    re.IGNORECASE,
)
COMPUTED = re.compile(r"\{\d+\}")
# Whole files that write nothing for the screens in this way: prompts, shipped content,
# command-line output, and labels the screens already translate by key.
NOT_FOR_SCREENS = {
    "ai.py",
    "case_type_config.py",
    "case_type_preview.py",
    "catalog/presets.py",
    "classification.py",
    "embeddings.py",
    "evals/dataset.py",
    "evals/engines.py",
    "first_boot.py",
    "llm.py",
    "main.py",
    "permissions.py",
    "procedure_conclusions.py",
    "rate_limit.py",
    "schemas.py",
}
# Calls whose text is an error (worded by code elsewhere), a log line or a description.
NOT_SENTENCES = {"error", "getLogger", "info", "warning", "exception", "debug", "Field", "Query"}


def _template(node: ast.AST) -> str:
    """A literal, an f-string or a chain of +, as text with {n} for what is computed."""
    parts: list[str] = []

    def walk(part: ast.AST) -> None:
        if isinstance(part, ast.Constant) and isinstance(part.value, str):
            parts.append(part.value)
        elif isinstance(part, ast.JoinedStr):
            for value in part.values:
                walk(value)
        elif isinstance(part, ast.BinOp) and isinstance(part.op, ast.Add):
            walk(part.left)
            walk(part.right)
        else:
            parts.append("{%d}" % sum(1 for item in parts if COMPUTED.fullmatch(item)))

    walk(node)
    return "".join(parts)


def _is_text(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.JoinedStr)
        or (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add))
        or (isinstance(node, ast.Constant) and isinstance(node.value, str))
    )


def sentences() -> dict[str, str]:
    """Each French sentence the application writes, with where it is written."""
    found: dict[str, str] = {}
    for path in sorted(APP.rglob("*.py")):
        name = path.relative_to(APP).as_posix()
        if name in NOT_FOR_SCREENS or name.startswith("demo/"):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        skipped: set[int] = set()
        for node in ast.walk(tree):
            called = isinstance(node, ast.Call) and getattr(
                node.func, "id", getattr(node.func, "attr", "")
            )
            if called in NOT_SENTENCES:
                skipped.update(id(part) for part in ast.walk(node))
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
                skipped.add(id(node.value))  # a docstring

        def visit(node: ast.AST, name: str = name, skipped: set[int] = skipped) -> None:
            if id(node) in skipped:
                return
            if _is_text(node):
                text = _template(node)
                fixed = COMPUTED.sub("", text).strip()
                if FRENCH.search(fixed) and " " in fixed and len(fixed) > 5:
                    found.setdefault(text, f"{name}:{getattr(node, 'lineno', 0)}")
                    return
                if not isinstance(node, ast.BinOp):
                    return
            for child in ast.iter_child_nodes(node):
                visit(child)

        visit(tree)
    return found


pytestmark = pytest.mark.skipif(not ENGLISH.exists(), reason="the screens are not in this checkout")


def test_every_sentence_has_its_english_wording_or_a_reason_to_stay_french() -> None:
    english = json.loads(ENGLISH.read_text(encoding="utf-8"))
    left_alone = json.loads(LEFT_ALONE.read_text(encoding="utf-8"))
    missing = [
        f"{where}: {text!r}"
        for text, where in sentences().items()
        if text not in english and text not in left_alone
    ]
    assert not missing, (
        "Add the English wording to frontend/messages/server.en.json, or the reason to "
        "leave it in French to tests/sentences_not_translated.json:\n" + "\n".join(missing)
    )


def test_the_english_wording_carries_the_same_computed_values() -> None:
    english = json.loads(ENGLISH.read_text(encoding="utf-8"))
    wrong = [
        french
        for french, said in english.items()
        if sorted(COMPUTED.findall(french)) != sorted(COMPUTED.findall(said)) or not said.strip()
    ]
    assert not wrong, "Computed values differ between French and English:\n" + "\n".join(wrong)


def test_no_reason_is_kept_for_a_sentence_that_is_gone() -> None:
    written = sentences()
    left_alone = json.loads(LEFT_ALONE.read_text(encoding="utf-8"))
    stale = [text for text in left_alone if text not in written]
    assert not stale, "No longer written by the server:\n" + "\n".join(stale)
