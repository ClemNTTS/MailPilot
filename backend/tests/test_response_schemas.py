"""Every route that answers JSON says what it answers.

The screens take their types from the contract (``frontend/lib/api-schema.ts``): a route
without a response schema is typed ``unknown`` there, and a hand-written type takes its
place, free to drift.
"""

from app.main import app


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
    assert not routes_without_schema(), (
        "Give these routes a response_model, or a response_class if they do not answer JSON."
    )


def test_a_route_without_a_schema_is_seen() -> None:
    """The check itself: what it must refuse, and what it must let through."""
    assert _vague({})
    assert _vague({"type": "object", "additionalProperties": True})
    assert _vague({"type": "array", "items": {}})
    assert not _vague({"$ref": "#/components/schemas/CaseOut"})
    assert not _vague({"type": "array", "items": {"$ref": "#/components/schemas/CaseOut"}})
    assert not _vague({"type": "object", "properties": {"ok": {"type": "boolean"}}})
