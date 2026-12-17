import json
from pathlib import Path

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
    generate(tmp_path)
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


def test_without_generated_secret_the_development_password_is_kept(tmp_path: Path) -> None:
    assert "password" not in packaged_defaults({"MAILPILOT_SECRETS_DIR": str(tmp_path)})


def test_an_unreachable_api_ends_with_a_message_not_a_traceback(capsys) -> None:
    assert run(["--api", "http://127.0.0.1:9/api/v1"]) == 1
    assert "interrompu" in capsys.readouterr().err


def test_run_id_makes_a_replayable_copy_of_a_scenario() -> None:
    path = DATA / "emails" / "01-dossier-complet.eml"
    assert variant_bytes(path, None) == path.read_bytes()
    assert b"+recette@" in variant_bytes(path, "recette")
