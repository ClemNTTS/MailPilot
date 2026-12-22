from pathlib import Path

from cryptography.fernet import Fernet

from app.database import Settings, unsafe_production_settings
from app.first_boot import SECRETS, credentials, generate, main, resolve


def test_secrets_are_generated_once_and_never_overwritten(tmp_path: Path) -> None:
    assert sorted(generate(tmp_path)) == sorted(SECRETS)
    first = {name: (tmp_path / name).read_text() for name in SECRETS}
    assert generate(tmp_path) == []
    assert first == {name: (tmp_path / name).read_text() for name in SECRETS}
    assert len(set(first.values())) == len(SECRETS)
    Fernet(first["fernet_key"].encode())  # a usable encryption key
    assert len(first["secret_key"]) >= 32


def test_files_fill_the_environment_and_build_the_database_url(tmp_path: Path) -> None:
    generate(tmp_path)
    resolved = resolve({"POSTGRES_USER": "app", "PATH": "/bin"}, tmp_path)
    password = (tmp_path / "postgres_password").read_text()
    assert resolved["SECRET_KEY"] == (tmp_path / "secret_key").read_text()
    assert resolved["S3_SECRET_KEY"] == (tmp_path / "minio_password").read_text()
    assert (
        resolved["DATABASE_URL"] == f"postgresql+psycopg://app:{password}@postgres:5432/mailpilot"
    )
    assert resolved["PATH"] == "/bin"


def test_variables_set_by_the_operator_win_over_the_files(tmp_path: Path) -> None:
    generate(tmp_path)
    resolved = resolve({"SECRET_KEY": "from-vault", "DATABASE_URL": "postgresql://x"}, tmp_path)
    assert resolved["SECRET_KEY"] == "from-vault"
    assert resolved["DATABASE_URL"] == "postgresql://x"


def test_without_secret_files_the_environment_is_left_alone(tmp_path: Path) -> None:
    assert resolve({"A": "1"}, tmp_path) == {"A": "1"}
    assert "Aucun mot de passe" in credentials({}, tmp_path)


def test_credentials_show_the_initial_account(tmp_path: Path) -> None:
    generate(tmp_path)
    (tmp_path / "admin_password").write_text("inherited", encoding="utf-8")
    text = credentials({"INITIAL_ADMIN_EMAIL": "ops@example.test"}, tmp_path)
    assert "ops@example.test" in text and (tmp_path / "admin_password").read_text() in text


def test_unknown_command_is_rejected() -> None:
    assert main(["run"]) == 2 and main([]) == 2


def test_production_refuses_development_values() -> None:
    assert unsafe_production_settings(Settings(environment="development")) == []
    assert unsafe_production_settings(Settings(environment="production", fernet_key="")) == [
        "SECRET_KEY",
        "FERNET_KEY",
        "INITIAL_ADMIN_PASSWORD",
        "S3_SECRET_KEY",
    ]
    safe = Settings(
        environment="production",
        secret_key="s" * 48,
        fernet_key=Fernet.generate_key().decode(),
        initial_admin_password="generated-password",
        s3_secret_key="generated-storage-key",
    )
    assert unsafe_production_settings(safe) == []


def test_a_maintenance_command_starts_again_with_the_secrets(tmp_path: Path, monkeypatch) -> None:
    from app import first_boot

    calls: list[tuple[list[str], dict[str, str]]] = []
    monkeypatch.setattr(
        first_boot.os, "execvpe", lambda program, argv, env: calls.append((argv, env))
    )
    monkeypatch.setattr(first_boot.sys, "argv", ["fingerprint.py", "argument"])
    monkeypatch.setenv("MAILPILOT_SECRETS_DIR", str(tmp_path))
    monkeypatch.delenv(first_boot.RELOADED, raising=False)

    # Sources, tests: no secrets directory, nothing happens.
    first_boot.reload_with_secrets("app.fingerprint")
    assert calls == []

    generate(tmp_path)
    first_boot.reload_with_secrets("app.fingerprint")
    ((argv, environment),) = calls
    assert argv[1:] == ["-m", "app.fingerprint", "argument"]
    assert environment["DATABASE_URL"].startswith("postgresql+psycopg://")
    assert environment[first_boot.RELOADED] == "1"

    # The second start must not start a third.
    monkeypatch.setenv(first_boot.RELOADED, "1")
    first_boot.reload_with_secrets("app.fingerprint")
    assert len(calls) == 1
