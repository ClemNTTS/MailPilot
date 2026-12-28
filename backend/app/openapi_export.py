"""Write the API contract, as the frontend's generated types read it.

    python -m app.openapi_export > ../frontend/openapi.json

The application version is left out: the contract must not change with each release.

    python -m app.openapi_export --free-fields

lists the fields of the answers that are still a free dictionary — an object or a list
the contract says nothing about — and ends on their count.
"""

import json
import sys

from .main import app


def contract() -> str:
    schema = app.openapi()
    schema["info"]["version"] = "-"
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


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


SAYS_NOTHING = {"title", "description", "default", "examples"}


def _free(schema: object, models: dict | None = None) -> bool:
    """An object with no named key and no type for its values, a list of anything, or a
    schema that says nothing — directly, or through the model it names."""
    if not isinstance(schema, dict):
        return False
    if "$ref" in schema:
        name = str(schema["$ref"]).rsplit("/", 1)[-1]
        # A named model with keys is not free; one that says nothing (JsonValue) is.
        return _free((models or {}).get(name, {"type": "string"}), None)
    for several in ("anyOf", "oneOf", "allOf"):
        if several in schema:
            return any(_free(option, models) for option in schema[several])
    if schema.get("type") == "object":
        values = schema.get("additionalProperties")
        if "properties" in schema:
            return False
        return _free(values, models) if isinstance(values, dict) and values else True
    if schema.get("type") == "array":
        return _free(schema.get("items"), models) if schema.get("items") else True
    return not set(schema) - SAYS_NOTHING


def free_fields(schema: dict | None = None) -> list[str]:
    """``Model.field`` for every free field of a model an answer can carry."""
    schema = schema or app.openapi()
    models = schema["components"]["schemas"]
    todo: set[str] = set()
    for operations in schema["paths"].values():
        for operation in operations.values():
            for status, response in operation["responses"].items():
                if status.startswith("2"):
                    _named(response, todo)
    answered: set[str] = set()
    while todo:
        name = todo.pop()
        if name not in answered:
            answered.add(name)
            _named(models[name], todo)
    return [
        f"{name}.{key}"
        for name in sorted(answered)
        for key, value in models[name].get("properties", {}).items()
        if _free(value, models)
    ]


if __name__ == "__main__":
    if sys.argv[1:] == ["--free-fields"]:
        found = free_fields()
        print("\n".join([*found, f"{len(found)} free fields"]))
    else:
        sys.stdout.buffer.write(contract().encode("utf-8"))
