"""The answers say what they carry: no new free dictionary, and no key lost by a type.

``python -m app.openapi_export --free-fields`` lists the fields of the answers the
contract says nothing about — a key of a named shape included. Each one is in
``answers_open_by_nature.json`` with the reason it cannot be closed today.
"""

import json
from pathlib import Path

from pydantic import TypeAdapter

from app import answer_shapes, schemas
from app.integrations import responses
from app.openapi_export import _free, free_fields

OPEN_BY_NATURE = json.loads(
    (Path(__file__).parent / "answers_open_by_nature.json").read_text(encoding="utf-8")
)


def test_no_answer_field_is_free_without_a_reason() -> None:
    found = set(free_fields())
    assert found - set(OPEN_BY_NATURE) == set(), (
        "Give these fields a type, or a reason in tests/answers_open_by_nature.json."
    )
    assert set(OPEN_BY_NATURE) - found == set(), "Typed since: take them out of the list."
    assert all(reason.strip() for reason in OPEN_BY_NATURE.values())


def test_a_free_field_is_seen() -> None:
    """The check itself: what it must count, and what it must let through."""
    assert _free({"type": "object"})
    assert _free({"type": "object", "additionalProperties": True})
    assert _free({"anyOf": [{"type": "object"}, {"type": "null"}]})
    assert _free({"type": "array", "items": {}})
    assert _free({"type": "array", "items": {"type": "object"}})
    assert _free({})
    assert not _free({"$ref": "#/components/schemas/DecisionRules"})
    # A name is not a type: the model it names may say nothing (JsonValue does not).
    models = {"JsonValue": {}, "Rules": {"type": "object", "properties": {"a": {}}}}
    assert _free({"$ref": "#/components/schemas/JsonValue"}, models)
    assert _free({"type": "array", "items": {"$ref": "#/components/schemas/JsonValue"}}, models)
    assert not _free({"$ref": "#/components/schemas/Rules"}, models)
    assert _free({"title": "Answer"})
    assert _free({"title": "Answer", "description": "Anything", "default": None})
    assert not _free({"type": "object", "additionalProperties": {"type": "string"}})
    assert not _free({"type": "object", "properties": {"ok": {"type": "boolean"}}})
    assert not _free({"type": "string"})


def same(shape: object, stored: object) -> None:
    """Read through its type and written back, a stored value is byte for byte what it
    was: no key added, dropped or moved, no value turned into another."""
    adapter = TypeAdapter(shape)
    written = adapter.dump_json(adapter.validate_python(stored)).decode("utf-8")
    assert written == json.dumps(stored, separators=(",", ":"), ensure_ascii=False)


def test_what_a_shape_would_have_changed_is_sent_as_stored() -> None:
    """Why these fields are described and not validated: each of these values is one the
    shape itself would have reordered, converted or refused."""
    # Keys in the order they were saved, not in the order the shape names them.
    same(answer_shapes.DecisionRulesOut, {"review_risk": "high", "minimum_completeness": 80})
    same(answer_shapes.ValidationRulesOut, {"max_length": 5, "regex": "a", "cross_checks": []})
    # « true » is accepted on the way in for a number, and stays « true ».
    same(answer_shapes.DecisionRulesOut, {"minimum_completeness": True})
    # A row written outside the API is sent, not answered by a 500.
    same(answer_shapes.DocumentErrorsOut, {"message": None})
    same(answer_shapes.TrialInputOut, {"sender": None})
    same(answer_shapes.DecisionRulesOut, {"rule_outcomes": {"a": 1}})
    same(answer_shapes.ValidationRulesOut, {"allowed_values": None})
    same(answer_shapes.TextsOut, {"a": 1})
    same(answer_shapes.ExportLineOut, {"ok": True, "list": [1]})


def test_a_typed_answer_is_byte_for_byte_what_was_stored() -> None:
    # Nothing set: no key appears, where a model would have listed seven nulls.
    same(answer_shapes.DecisionRulesOut, {})
    same(
        answer_shapes.DecisionRulesOut,
        {
            "minimum_completeness": 80,
            "off_topic_threshold": 37.5,
            "off_topic_reply": False,
            "rule_outcomes": {"format:iban": "warning"},
            "review_risk": "high",
        },
    )
    # Typed by hand in the field form: kept as typed, the unknown rule with the others.
    same(
        answer_shapes.ValidationRulesOut,
        {
            "cross_checks": [{"with": "iban", "operator": "equals", "kept": [1, {"a": None}]}],
            "regex": "^FR",
            "allowed_values": ["a", 1, None],
            "min_length": "3",
            "max_age_days": 90,
            "country": {"any": "shape"},
            "a_rule_nobody_named": {"nested": [1.5, True]},
        },
    )
    same(answer_shapes.DocumentErrorsOut, {})
    same(answer_shapes.DocumentErrorsOut, {"message": "Modèle illisible", "another": 1})
    # A trial stored before a key existed has no such key, and gets none.
    same(answer_shapes.TrialInputOut, {"case_type_id": "t", "name": "Essai", "subject": "s"})
    same(
        answer_shapes.TrialInputOut,
        {
            "case_type_id": "t",
            "raw_eml": None,
            "attachments": [{"filename": "a.pdf", "mime_type": "application/pdf"}],
            "service_mode": "simulated",
        },
    )
    # No « document » key for a connector that sends none; 100 stays 100, not 100.0.
    same(
        answer_shapes.DeliveryBodyOut,
        {"event": "case.ready", "test": True, "data": {"case": {"completeness_score": 100}}},
    )
    same(answer_shapes.MappingTargetOut, {"supplier": {"bank": {"iban": "FR76", "bic": None}}})


def test_the_models_carry_these_shapes_unchanged() -> None:
    export = responses.CaseExportOut(
        schema_version="1",
        items=[{"reference": "SUP-1", "completeness_score": 100.0, "iban": None, "count": 3}],
        total=1,
    )
    assert export.model_dump(mode="json")["items"] == [
        {"reference": "SUP-1", "completeness_score": 100.0, "iban": None, "count": 3}
    ]
    assert type(export.items[0]["count"]) is int
    snapshot = schemas.DocumentInputSnapshot(values={"nom": "Dupont", "iban": None, "vide": ""})
    assert snapshot.model_dump()["values"] == {"nom": "Dupont", "iban": None, "vide": ""}


def test_no_key_of_these_shapes_is_announced_as_always_there() -> None:
    """The screens' types are generated from the contract: a key said required there
    is read without a check, and these keys are only there when they were set."""
    from app.openapi_export import app

    names = {
        "DecisionRules",
        "ValidationRules",
        "CrossCheck",
        "DocumentErrors",
        "TrialInput",
        "TrialAttachment",
        "DeliveryBody",
    }
    found: dict[str, object] = {}

    def look(node: object) -> None:
        """A shape is written in a field, or named once when several fields carry it."""
        if isinstance(node, dict):
            if (
                isinstance(node.get("title"), str)
                and node["title"] in names
                and "properties" in node
            ):
                found[str(node["title"])] = node.get("required")
            for value in node.values():
                look(value)
        elif isinstance(node, list):
            for value in node:
                look(value)

    look(app.openapi())
    assert set(found) == names
    assert {name: required for name, required in found.items() if required} == {}
