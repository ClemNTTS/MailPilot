"""Every route that answers JSON says what it answers.

The screens take their types from the contract (``frontend/lib/api-schema.ts``): a route
without a response schema is typed ``unknown`` there, and a hand-written type takes its
place, free to drift. Run alone to list what is left::

    uv run --extra dev pytest -q tests/test_response_schemas.py
"""

import json
from pathlib import Path

from app.main import app

# Routes still to be given a schema. Only shrinks: an entry that got its schema, or whose
# route is gone, fails the test until it is removed from the file.
PENDING = Path(__file__).with_name("routes_without_response_schema.json")


def _vague(schema: dict) -> bool:
    """No schema, or one that says no more than « an object » or « a list »."""
    if not schema:
        return True
    if "$ref" in schema or "anyOf" in schema or "oneOf" in schema or "allOf" in schema:
        return False
    if schema.get("type") == "object":
        return "properties" not in schema
    if schema.get("type") == "array":
        return _vague(schema.get("items") or {})
    return False


def routes_without_schema() -> list[str]:
    found = []
    for path, operations in app.openapi()["paths"].items():
        for method, operation in operations.items():
            for status, response in operation["responses"].items():
                content = response.get("content", {})
                if status.startswith("2") and "application/json" in content:
                    if _vague(content["application/json"].get("schema") or {}):
                        found.append(f"{method.upper()} {path}")
    return sorted(found)


def test_every_json_route_declares_what_it_answers() -> None:
    pending = json.loads(PENDING.read_text(encoding="utf-8")) if PENDING.exists() else []
    found = routes_without_schema()

    new = sorted(set(found) - set(pending))
    assert not new, (
        "Give these routes a response_model (or a response_class if they do not answer "
        f"JSON): {new}"
    )
    done = sorted(set(pending) - set(found))
    assert not done, f"Remove from {PENDING.name}, they have their schema now: {done}"
