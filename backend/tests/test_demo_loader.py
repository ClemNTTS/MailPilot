import json
from pathlib import Path

import pytest

from app.demo.__main__ import packaged_defaults, run
from app.demo.loader import DATA, parse_args, variant_bytes
from app.first_boot import generate


def test_every_file_the_loader_needs_ships_with_the_package() -> None:
    manifest = json.loads((DATA / "manifest.json").read_text(encoding="utf-8"))
    assert len(manifest["scenarios"]) == 6
    for scenario in manifest["scenarios"]:
        assert (DATA / "emails" / scenario["filename"]).is_file()
    assert (DATA / "procedure-controle-fournisseur.txt").is_file()
    for extension in ("docx", "pptx", "xlsx"):
        assert (DATA / "templates" / f"fiche-fournisseur.{extension}").is_file()


def test_packaged_run_signs_in_with_the_generated_account(tmp_path: Path) -> None:
    # Only an installation older than the on-screen first run holds such a password.
    generate(tmp_path)
    (tmp_path / "admin_password").write_text("inherited", encoding="utf-8")
    defaults = packaged_defaults(
        {"MAILPILOT_SECRETS_DIR": str(tmp_path), "INITIAL_ADMIN_EMAIL": "ops@example.test"}
    )
    assert defaults["password"] == (tmp_path / "admin_password").read_text()
    assert defaults["email"] == "ops@example.test"
    assert defaults["local_mailpit"] is True
    args = parse_args([], defaults)
    assert args.verify is False and args.api == "http://localhost:8000/api/v1"


def test_explicit_arguments_win_over_packaged_defaults(tmp_path: Path) -> None:
    generate(tmp_path)
    defaults = packaged_defaults({"MAILPILOT_SECRETS_DIR": str(tmp_path)})
    args = parse_args(["--password", "changed", "--verify"], defaults)
    assert args.password == "changed" and args.verify is True


def test_a_new_installation_has_no_password_to_sign_in_with(tmp_path: Path) -> None:
    generate(tmp_path)
    assert "password" not in packaged_defaults({"MAILPILOT_SECRETS_DIR": str(tmp_path)})


def test_without_generated_secret_the_development_password_is_kept(tmp_path: Path) -> None:
    assert "password" not in packaged_defaults({"MAILPILOT_SECRETS_DIR": str(tmp_path)})


def test_an_unreachable_api_ends_with_a_message_not_a_traceback(capsys) -> None:
    assert run(["--api", "http://127.0.0.1:9/api/v1"]) == 1
    assert "interrompu" in capsys.readouterr().err


def test_run_id_makes_a_replayable_copy_of_a_scenario() -> None:
    path = DATA / "emails" / "01-dossier-complet.eml"
    assert variant_bytes(path, None) == path.read_bytes()
    assert b"+recette@" in variant_bytes(path, "recette")


def test_without_an_ai_engine_the_examples_are_still_loaded(monkeypatch, capsys) -> None:
    import httpx

    from app.demo import loader

    asked: list[str] = []

    def answer(request: httpx.Request) -> httpx.Response:
        asked.append(f"{request.method} {request.url.path}")
        if request.url.path.endswith("/auth/login"):
            return httpx.Response(200, json={}, headers={"set-cookie": "csrf_token=t; Path=/"})
        if request.url.path.endswith("/settings/ai"):
            return httpx.Response(200, json={"current": {"ready": False, "label": "Aucun"}})
        return httpx.Response(500)

    real_client = httpx.Client
    monkeypatch.setattr(
        loader.httpx,
        "Client",
        lambda **kwargs: real_client(transport=httpx.MockTransport(answer), **kwargs),
    )
    # The stand-in server answers nothing after the engine: the load fails there, which
    # shows it went on instead of stopping at the missing engine.
    with pytest.raises(RuntimeError, match="Lecture des boîtes"):
        loader.load(loader.parse_args([]))
    assert asked[:3] == [
        "POST /api/v1/auth/login",
        "GET /api/v1/settings/ai",
        "GET /api/v1/mailboxes",
    ]
    # It says what reads the examples, and what real mail will need.
    message = capsys.readouterr().out
    assert "règles fixes" in message and "Paramètres > Moteur d’IA" in message


def test_demo_accounts_take_the_loader_password_and_tolerate_a_second_run() -> None:
    import httpx

    from app.demo.loader import ensure_accounts

    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        body = json.loads(request.content)
        already = any(item["email"] == body["email"] for item in seen)
        seen.append(body)
        return httpx.Response(409 if already else 200, json={"id": "user"})

    with httpx.Client(base_url="http://api", transport=httpx.MockTransport(handler)) as client:
        first = ensure_accounts(client, {}, "admin@demo.mailpilot.fr", "un-mot-de-passe-long")
        second = ensure_accounts(client, {}, "admin@demo.mailpilot.fr", "un-mot-de-passe-long")

    assert first == second == ["relecteur@demo.mailpilot.fr", "operateur@demo.mailpilot.fr"]
    assert {item["role"] for item in seen} == {"reviewer", "operator"}
    assert {item["password"] for item in seen} == {"un-mot-de-passe-long"}
