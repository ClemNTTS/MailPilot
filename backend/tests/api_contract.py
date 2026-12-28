"""What an API client would see break between two contracts: not collected as tests.

``breaking(published, current)`` lists, in sentences, what a client written against the
published contract can no longer rely on in the answers:

- a route that is gone, a success code that is gone (a 201 that became a 200), a kind of
  content that is gone (a PDF that became a page);
- a field that is gone — a renamed field is a field that is gone;
- a type or a format that changed, a field that may now be ``null``;
- a value that could not come before (one more word in a closed list);
- a field that was always there and may now be absent.

A change inside a named model is told once, under the name of the model, whatever the
number of routes that carry it: the sentence is what is written down when the change is
accepted, and it must not depend on the route it was first met on.

What is added to an object breaks nobody and is not listed. Out of reach, on purpose:
what a request must send, and the answers of an error.
"""

import re

Schema = dict[str, object]
ANY = "any"
JSON = "application/json"


class Contract:
    def __init__(self, document: Schema) -> None:
        self.document = document
        components = document.get("components") or {}
        self.models: dict[str, Schema] = components.get("schemas") or {}  # type: ignore[attr-defined]

    def options(self, schema: object, name: str = "") -> list[tuple[str, Schema]]:
        """The alternatives of a schema, each with the name of its model if it has one."""
        if not isinstance(schema, dict):
            return [(name, {})]
        if "$ref" in schema:
            name = str(schema["$ref"]).rsplit("/", 1)[-1]
            return self.options(self.models.get(name, {}), name)
        for several in ("anyOf", "oneOf"):
            if several in schema:
                return [one for option in schema[several] for one in self.options(option)]
        if "allOf" in schema:
            # All of them at once: one object with the keys of each.
            merged: Schema = {key: value for key, value in schema.items() if key != "allOf"}
            names = []
            for part in schema["allOf"]:
                for part_name, option in self.options(part):
                    names.append(part_name)
                    for key, value in option.items():
                        if key == "properties":
                            merged["properties"] = {**merged.get("properties", {}), **value}  # type: ignore[dict-item]
                        elif key == "required":
                            merged["required"] = [*merged.get("required", []), *value]  # type: ignore[misc]
                        else:
                            merged.setdefault(key, value)
            return [(names[0] if len(names) == 1 else name, merged)]
        if isinstance(schema.get("type"), list):
            return [(name, {**schema, "type": one}) for one in schema["type"]]
        return [(name, schema)]


def kind(option: Schema) -> str:
    """« string », « null », « array », « object »…, or « any » when nothing is said."""
    if "type" in option:
        return str(option["type"])
    if "properties" in option or "additionalProperties" in option:
        return "object"
    values = _values(option)
    return _kind_of(next(iter(values))) if values else ANY


def _values(option: Schema) -> set[object] | None:
    """The closed list of values of a schema, or nothing when it is not closed."""
    if "enum" in option:
        return set(option["enum"])  # type: ignore[call-overload]
    return {option["const"]} if "const" in option else None


def _kind_of(value: object) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    return "string" if isinstance(value, str) else "object"


def _answers(contract: Contract) -> dict[str, dict[str, dict[str, object]]]:
    """« GET /path/{} » → success code → kind of content → its schema."""
    found: dict[str, dict[str, dict[str, object]]] = {}
    for path, operations in (contract.document.get("paths") or {}).items():  # type: ignore[attr-defined]
        # The name of a path parameter is not part of the address.
        address = re.sub(r"\{[^}]*\}", "{}", path)
        for method, operation in operations.items():
            if not isinstance(operation, dict) or "responses" not in operation:
                continue
            codes = {}
            for code, response in operation["responses"].items():
                if str(code).startswith("2"):
                    content = response.get("content") or {}
                    codes[str(code)] = {
                        media: body.get("schema") or {} for media, body in content.items()
                    }
            found[f"{method.upper()} {address}"] = codes
    return found


class Comparison:
    def __init__(self, before: Contract, after: Contract) -> None:
        self.before, self.after = before, after
        self.found: list[str] = []
        self.models_seen: set[tuple[str, str]] = set()

    def compare(self, where: str, old: object, new: object) -> None:
        old_options = self.before.options(old)
        new_options = self.after.options(new)
        old_kinds = {kind(option) for _, option in old_options}
        new_kinds = {kind(option) for _, option in new_options}
        # Said to be anything before: a type given since takes nothing away. The reverse does.
        if ANY in old_kinds:
            return
        if ANY in new_kinds:
            self.found.append(f"{where}: type changed from {_named(old_kinds)} to anything")
            return
        # An integer where a number was promised is still a number.
        if new_kinds - old_kinds - ({"integer"} if "number" in old_kinds else set()):
            self.found.append(
                f"{where}: type changed from {_named(old_kinds)} to {_named(new_kinds)}"
            )
        for old_name, old_option in old_options:
            match = self._match(old_name, old_option, new_options)
            if match is None:
                continue
            new_name, new_option = match
            inside = where
            if old_name:
                # A named model is compared once, and told under its name.
                if (old_name, new_name) in self.models_seen:
                    continue
                self.models_seen.add((old_name, new_name))
                inside = old_name
            self._compare_option(inside, old_option, new_option)

    def _match(
        self, name: str, option: Schema, candidates: list[tuple[str, Schema]]
    ) -> tuple[str, Schema] | None:
        wanted = kind(option)
        same = [one for one in candidates if kind(one[1]) == wanted]
        if wanted == "number" and not same:
            same = [one for one in candidates if kind(one[1]) == "integer"]
        if not same:
            return None
        named = [one for one in same if name and one[0] == name]
        if named:
            return named[0]
        # Several objects in a choice: the one that shares the most keys.
        keys = set(option.get("properties") or {})  # type: ignore[call-overload]
        return max(same, key=lambda one: len(keys & set(one[1].get("properties") or {})))  # type: ignore[call-overload]

    def _compare_option(self, where: str, old: Schema, new: Schema) -> None:
        if old.get("format") and old.get("format") != new.get("format"):
            self.found.append(
                f"{where}: format changed from {old['format']} to {new.get('format') or 'none'}"
            )
        allowed = _values(old)
        if allowed is not None:
            now = _values(new)
            if now is None:
                self.found.append(f"{where}: was one of a closed list, may now be anything")
            else:
                for value in sorted(now - allowed, key=str):
                    self.found.append(f"{where}: may now be « {value} »")
        if kind(old) == "array":
            self.compare(f"{where}[]", old.get("items") or {}, new.get("items") or {})
            old_places: list = old.get("prefixItems") or []  # type: ignore[assignment]
            new_places: list = new.get("prefixItems") or []  # type: ignore[assignment]
            for place, item in enumerate(old_places):
                if place >= len(new_places):
                    self.found.append(f"{where}[{place}]: removed")
                else:
                    self.compare(f"{where}[{place}]", item, new_places[place])
        if kind(old) == "object":
            old_fields: Schema = old.get("properties") or {}  # type: ignore[assignment]
            new_fields: Schema = new.get("properties") or {}  # type: ignore[assignment]
            always = set(new.get("required") or [])  # type: ignore[call-overload]
            for name, field in old_fields.items():
                if name not in new_fields:
                    self.found.append(f"{where}.{name}: field removed")
                    continue
                if name in (old.get("required") or []) and name not in always:  # type: ignore[operator]
                    self.found.append(f"{where}.{name}: was always there, may now be absent")
                self.compare(f"{where}.{name}", field, new_fields[name])
            # A dictionary: what each of its values was promised to be.
            values = old.get("additionalProperties")
            if isinstance(values, dict) and values:
                others = new.get("additionalProperties")
                self.compare(f"{where}.*", values, others if isinstance(others, dict) else {})


def _named(kinds: set[str]) -> str:
    return " | ".join(sorted(kinds))


def breaking(published: Schema, current: Schema) -> list[str]:
    before, after = Contract(published), Contract(current)
    old_routes, new_routes = _answers(before), _answers(after)
    comparison = Comparison(before, after)
    found = comparison.found
    for route, codes in sorted(old_routes.items()):
        if route not in new_routes:
            found.append(f"{route}: route removed")
            continue
        for code, contents in sorted(codes.items()):
            if code not in new_routes[route]:
                now = ", ".join(sorted(new_routes[route])) or "none"
                found.append(f"{route}: answer {code} removed (now {now})")
                continue
            for media, schema in sorted(contents.items()):
                if media not in new_routes[route][code]:
                    found.append(f"{route} {code}: no longer answers {media}")
                elif media == JSON:
                    comparison.compare(f"{route} {code}", schema, new_routes[route][code][media])
    return sorted(set(found))
