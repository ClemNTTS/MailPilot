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


def _named(node: object, found: set[str]) -> None:
    """The schemas a piece of the contract refers to."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "$ref":
                found.add(str(value).rsplit("/", 1)[-1])
            else:
                _named(value, found)
    elif isinstance(node, list):
        for value in node:
            _named(value, found)


def answers_with_an_optional_default() -> dict[str, list[str]]:
    contract = app.openapi()
    schemas = contract["components"]["schemas"]
    todo: set[str] = set()
    for operations in contract["paths"].values():
        for operation in operations.values():
            _named(operation["responses"], todo)
    answered: set[str] = set()
    while todo:
        name = todo.pop()
        if name not in answered:
            answered.add(name)
            _named(schemas[name], todo)
    found = {}
    for name in sorted(answered):
        required = schemas[name].get("required", [])
        loose = [
            key
            for key, value in schemas[name].get("properties", {}).items()
            if "default" in value and key not in required
        ]
        if loose:
            found[name] = loose
    return found


def test_an_answer_lists_its_defaulted_fields_as_required() -> None:
    """The screens' types are generated with ``--default-non-nullable false``, so that a
    request may leave out what the server defaults. An answer always carries its fields:
    one that has a default must still be listed as required, or the screens read it as
    « maybe absent »."""
    assert not answers_with_an_optional_default(), (
        "Give these answer models model_config = ANSWER (app/schemas.py)."
    )


def test_a_trial_stored_without_its_parts_still_answers() -> None:
    """A stored result is read back through the model: a missing part must not be a 500."""
    from app import schemas

    old = schemas.SandboxResult.model_validate({})
    assert old.values == [] and old.execution is None
    partial = schemas.SandboxResult.model_validate(
        {
            "values": [
                {
                    "key": "iban",
                    "label": "IBAN",
                    "found": False,
                    "required": True,
                    "confidence": 0,
                    "result": "missing",
                }
            ],
            "metrics": {"provider": "deterministic", "another_key": 1},
        }
    )
    assert partial.values[0].source is None
    assert partial.metrics.provider == "deterministic"
