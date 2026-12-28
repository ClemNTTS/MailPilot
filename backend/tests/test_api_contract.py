"""The answers of the API keep what the last published release promised.

The contract of this commit (``frontend/openapi.json``, which another test holds equal to
the server's) is compared with the one of the last release tag. What ``api_contract``
calls breaking makes the test fail, unless the change is written down, with its reason,
in ``accepted_api_changes.json`` — which is also what the release notes must then say.

That file names the release it is counted from. Once a newer release is out, what it
lists has been published: it counts for nothing, and is emptied by the first change
written down after it. Nothing has to be done on the day of a release.
"""

import copy
import json
import subprocess
from pathlib import Path

from api_contract import breaking

ROOT = Path(__file__).resolve().parents[2]
ACCEPTED = json.loads(
    (Path(__file__).parent / "accepted_api_changes.json").read_text(encoding="utf-8")
)


def git(*arguments: str) -> str:
    result = subprocess.run(
        ["git", *arguments], cwd=ROOT, capture_output=True, encoding="utf-8", check=False
    )
    assert result.returncode == 0, (
        f"git {' '.join(arguments)}: {result.stderr.strip()[-300:]} — the release tags "
        "are needed (git fetch --tags; in CI, a checkout with fetch-depth: 0)."
    )
    return result.stdout


def current() -> dict:
    return json.loads((ROOT / "frontend" / "openapi.json").read_text(encoding="utf-8"))


def published() -> tuple[str, dict]:
    tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*").strip()
    return tag, json.loads(git("show", f"{tag}:frontend/openapi.json"))


def test_nothing_the_last_release_promised_is_gone_without_being_written_down() -> None:
    tag, before = published()
    # Counted from an older release: already published with it, nothing is accepted here.
    accepted = set(ACCEPTED["changes"]) if ACCEPTED["since"] == tag else set()
    found = set(breaking(before, current()))
    assert found - accepted == set(), (
        f"These changes break a client of {tag}. Undo them, or write each one down with "
        f"its reason in backend/tests/accepted_api_changes.json (« since »: « {tag} », "
        "older entries taken out) and in the CHANGELOG."
    )
    assert accepted - found == set(), "Written down but not found: take them out."
    assert all(str(reason).strip() for reason in ACCEPTED["changes"].values())


def test_a_field_taken_out_of_todays_contract_is_seen() -> None:
    """On the real contract: one field removed from one answer, and the check says which."""
    before = current()
    after = copy.deepcopy(before)
    del after["components"]["schemas"]["UserOut"]["properties"]["email"]
    # Told once, under the name of the model, however many routes answer with it.
    assert breaking(before, after) == ["UserOut.email: field removed"]
    assert breaking(before, copy.deepcopy(before)) == []


def test_a_model_only_reached_through_a_dictionary_is_looked_at() -> None:
    """On the real contract: these models are the values of a dictionary, nothing else."""
    before = current()
    after = copy.deepcopy(before)
    del after["components"]["schemas"]["HealthCheckOut"]["properties"]["error"]
    assert breaking(before, after) == ["HealthCheckOut.error: field removed"]


def contract(answer: dict, code: str = "200", models: dict | None = None) -> dict:
    schema = {"content": {"application/json": {"schema": answer}}}
    return {
        "paths": {"/things": {"get": {"responses": {code: schema, "422": {}}}}},
        "components": {"schemas": models or {}},
    }


def thing(properties: dict, required: list[str] | None = None) -> dict:
    return {"type": "object", "properties": properties, "required": required or []}


TEXT, NUMBER = {"type": "string"}, {"type": "number"}
MAYBE_TEXT = {"anyOf": [TEXT, {"type": "null"}]}


def test_what_breaks_a_client_is_listed() -> None:
    old = contract(thing({"name": TEXT, "size": NUMBER}, ["name"]))
    # A field gone; a field renamed is a field gone.
    assert breaking(old, contract(thing({"name": TEXT}, ["name"]))) == [
        "GET /things 200.size: field removed"
    ]
    assert breaking(old, contract(thing({"label": TEXT, "size": NUMBER}))) == [
        "GET /things 200.name: field removed"
    ]
    # A type that changed, a field that may now be nothing, a field that may now be absent.
    assert breaking(old, contract(thing({"name": TEXT, "size": TEXT}, ["name"]))) == [
        "GET /things 200.size: type changed from number to string"
    ]
    assert breaking(old, contract(thing({"name": MAYBE_TEXT, "size": NUMBER}, ["name"]))) == [
        "GET /things 200.name: type changed from string to null | string"
    ]
    assert breaking(old, contract(thing({"name": TEXT, "size": NUMBER}))) == [
        "GET /things 200.name: was always there, may now be absent"
    ]
    # A success code that changed, a route that is gone.
    assert breaking(old, contract(thing({"name": TEXT, "size": NUMBER}, ["name"]), "201")) == [
        "GET /things: answer 200 removed (now 201)"
    ]
    assert breaking(old, {"paths": {}}) == ["GET /things: route removed"]


def test_it_looks_inside_lists_and_named_models() -> None:
    models = {"Thing": thing({"name": TEXT, "parts": {"type": "array", "items": TEXT}})}
    old = contract(
        {"type": "array", "items": {"$ref": "#/components/schemas/Thing"}}, "200", models
    )
    renamed = {"Item": thing({"name": TEXT, "parts": {"type": "array", "items": NUMBER}})}
    new = contract(
        {"type": "array", "items": {"$ref": "#/components/schemas/Item"}}, "200", renamed
    )
    # The name of a model is not a promise; what it holds is.
    assert breaking(old, new) == ["Thing.parts[]: type changed from string to number"]


def test_it_looks_inside_dictionaries_combined_models_and_choices() -> None:
    value = {"$ref": "#/components/schemas/Value"}
    old = contract(
        thing({"values": {"type": "object", "additionalProperties": value}}),
        models={"Value": thing({"status": TEXT, "text": TEXT})},
    )
    new = contract(
        thing({"values": {"type": "object", "additionalProperties": value}}),
        models={"Value": thing({"text": TEXT})},
    )
    assert breaking(old, new) == ["Value.status: field removed"]
    texts = contract(thing({"values": {"type": "object", "additionalProperties": TEXT}}))
    numbers = contract(thing({"values": {"type": "object", "additionalProperties": NUMBER}}))
    assert breaking(texts, numbers) == [
        "GET /things 200.values.*: type changed from string to number"
    ]
    # « allOf »: one object with the keys of each part.
    combined = {"allOf": [{"$ref": "#/components/schemas/Base"}]}
    assert breaking(
        contract(combined, models={"Base": thing({"a": TEXT, "b": TEXT})}),
        contract(combined, models={"Base": thing({"a": TEXT})}),
    ) == ["Base.b: field removed"]
    # A choice between two objects, unchanged: each is compared with its own.
    choice = {"oneOf": [thing({"x": TEXT}), thing({"y": TEXT})]}
    assert breaking(contract(choice), contract(choice)) == []
    # An object that no longer says « type: object » is still compared.
    assert breaking(
        contract(thing({"a": TEXT, "b": TEXT})), contract({"properties": {"a": TEXT}})
    ) == ["GET /things 200.b: field removed"]


def test_closed_lists_formats_and_kinds_of_content() -> None:
    def word(*values: str) -> dict:
        return {"type": "string", "enum": list(values)}

    old = contract(thing({"state": word("open", "closed")}))
    assert breaking(old, contract(thing({"state": word("open", "closed", "lost")}))) == [
        "GET /things 200.state: may now be « lost »"
    ]
    assert breaking(old, contract(thing({"state": TEXT}))) == [
        "GET /things 200.state: was one of a closed list, may now be anything"
    ]
    # A word that can no longer come takes nothing from the one who reads.
    assert breaking(old, contract(thing({"state": word("open")}))) == []
    day = {"type": "string", "format": "date-time"}
    assert breaking(contract(thing({"at": day})), contract(thing({"at": TEXT}))) == [
        "GET /things 200.at: format changed from date-time to none"
    ]
    assert breaking(contract(thing({"at": TEXT})), contract(thing({"at": day}))) == []
    pdf = {
        "paths": {"/file": {"get": {"responses": {"200": {"content": {"application/pdf": {}}}}}}}
    }
    page = {"paths": {"/file": {"get": {"responses": {"200": {"content": {"text/html": {}}}}}}}}
    assert breaking(pdf, page) == ["GET /file 200: no longer answers application/pdf"]
    # The name given to a path parameter is not part of the address.
    one = {"paths": {"/things/{id}": {"get": {"responses": {"204": {}}}}}}
    other = {"paths": {"/things/{thing_id}": {"get": {"responses": {"204": {}}}}}}
    assert breaking(one, other) == []


def test_a_change_in_a_model_is_told_the_same_whatever_the_route() -> None:
    """The sentence is what gets written down: one model, one sentence, always the same."""
    ref = {"$ref": "#/components/schemas/Sub"}
    old_models = {"Sub": thing({"x": TEXT, "y": TEXT})}
    new_models = {"Sub": thing({"x": TEXT})}
    first = breaking(
        contract(thing({"b": ref}), models=old_models),
        contract(thing({"b": ref}), models=new_models),
    )
    second = breaking(
        contract(thing({"a": ref, "b": ref}), models=old_models),
        contract(thing({"a": ref, "b": ref}), models=new_models),
    )
    assert first == second == ["Sub.y: field removed"]


def test_written_down_for_an_older_release_counts_for_nothing(monkeypatch) -> None:
    """The day after a release, the file still names the one before: nothing fails, and
    nothing it lists is accepted any more."""
    import test_api_contract as itself

    before = current()
    gone = copy.deepcopy(before)
    del gone["components"]["schemas"]["UserOut"]["properties"]["email"]
    monkeypatch.setattr(itself, "current", lambda: gone)
    monkeypatch.setattr(itself, "published", lambda: ("v9.9.9", before))
    written = {"since": "v9.9.8", "changes": {"UserOut.email: field removed": "Accepté alors."}}
    monkeypatch.setattr(itself, "ACCEPTED", written)
    try:
        itself.test_nothing_the_last_release_promised_is_gone_without_being_written_down()
    except AssertionError as refusal:
        assert "v9.9.9" in str(refusal)
    else:
        raise AssertionError("An entry counted from an older release was accepted")
    # Written down for this release: accepted. And nothing to do when nothing changed.
    monkeypatch.setattr(itself, "ACCEPTED", {**written, "since": "v9.9.9"})
    itself.test_nothing_the_last_release_promised_is_gone_without_being_written_down()
    monkeypatch.setattr(itself, "current", lambda: before)
    monkeypatch.setattr(itself, "ACCEPTED", {**written, "since": "v9.9.8"})
    itself.test_nothing_the_last_release_promised_is_gone_without_being_written_down()


def test_what_breaks_nobody_is_let_through() -> None:
    old = contract(thing({"name": TEXT, "rules": {"type": "object"}, "size": NUMBER}, ["name"]))
    new = contract(
        thing(
            {
                "name": TEXT,
                # A free dictionary given its keys, a number said to be whole, a new field,
                # a field now always there.
                "rules": thing({"minimum": NUMBER}),
                "size": {"type": "integer"},
                "more": TEXT,
            },
            ["name", "size"],
        )
    )
    new["paths"]["/things"]["post"] = {"responses": {"201": {}}}
    assert breaking(old, new) == []
    # Nothing was said of the type, and something is said now.
    assert breaking(contract(thing({"any": {}})), contract(thing({"any": TEXT}))) == []
    assert breaking(contract(thing({"any": TEXT})), contract(thing({"any": {}}))) == [
        "GET /things 200.any: type changed from string to anything"
    ]
