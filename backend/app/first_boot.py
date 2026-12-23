"""Secrets of a packaged installation.

The distribution Compose file ships no secret. On first start a one-shot service runs
``init``: it writes one file per secret in a volume shared with PostgreSQL and MinIO.
Every MailPilot process is then started through ``run``, which turns those files into
the environment variables the settings expect. A variable that is already set always
wins, so an operator can still inject secrets from their own vault.

This module must not import the application: it runs before any setting exists.
"""

import base64
import os
import secrets
import sys
from collections.abc import Callable, Mapping
from pathlib import Path
from urllib.parse import quote

DEFAULT_DIRECTORY = "/run/mailpilot"
DEFAULT_ADMIN_EMAIL = "admin@demo.mailpilot.fr"


def _token() -> str:
    return secrets.token_urlsafe(48)


def _password() -> str:
    return secrets.token_urlsafe(24)


def _fernet_key() -> str:
    return base64.urlsafe_b64encode(os.urandom(32)).decode()


# file name -> (environment variable, generator)
SECRETS: dict[str, tuple[str, Callable[[], str]]] = {
    "secret_key": ("SECRET_KEY", _token),
    "fernet_key": ("FERNET_KEY", _fernet_key),
    "postgres_password": ("POSTGRES_PASSWORD", _password),
    "minio_password": ("S3_SECRET_KEY", _password),
}

# Installations made before the account was created on screen hold a generated
# administrator password. It is still read, never generated again.
LEGACY_SECRETS = {"admin_password": "INITIAL_ADMIN_PASSWORD"}


def secrets_directory(environ: Mapping[str, str]) -> Path:
    return Path(environ.get("MAILPILOT_SECRETS_DIR") or DEFAULT_DIRECTORY)


def generate(directory: Path) -> list[str]:
    """Create the missing secret files and return their names. Existing ones are kept."""
    directory.mkdir(parents=True, exist_ok=True)
    created = []
    for name, (_variable, make) in SECRETS.items():
        target = directory / name
        if target.exists():
            continue
        temporary = directory / f".{name}.tmp"
        temporary.write_text(make(), encoding="utf-8")
        # PostgreSQL and MinIO read their file under their own user.
        temporary.chmod(0o444)
        temporary.replace(target)
        created.append(name)
    return created


# The scripts of the image, and where the installation's own containers read them.
TOOLS_SOURCE = Path("/opt/mailpilot/tools")
TOOLS_VOLUME = Path("/tools")


def install_tools(source: Path = TOOLS_SOURCE, volume: Path = TOOLS_VOLUME) -> list[str]:
    """Put this image's backup, restore and update scripts in the volume that serves them.

    Written again at every start, so they are always those of the version that runs. An
    installation whose Compose file has no such volume (0.9 and before, which carry
    their own scripts) is left alone.

    A volume that cannot be written is said and passed over: the application does not
    stay down for its backup scripts.
    """
    if not source.is_dir() or not volume.is_dir():
        return []
    written = []
    for script in sorted(source.glob("*.sh")):
        # Under another name, then renamed: a script is never read half written.
        temporary = volume / f".{script.name}.tmp"
        try:
            # Left by a start cut short, and read-only: it could not be opened again.
            if temporary.exists():
                temporary.chmod(0o755)
                temporary.unlink()
            temporary.write_bytes(script.read_bytes())
            temporary.chmod(0o555)
            temporary.replace(volume / script.name)
        except OSError as problem:
            print(
                f"Script {script.name} non déposé dans {volume} ({problem}) : la sauvegarde, "
                "la restauration et la mise à jour gardent ceux qui s'y trouvent.",
                file=sys.stderr,
            )
            continue
        written.append(script.name)
    return written


def resolve(environ: Mapping[str, str], directory: Path) -> dict[str, str]:
    """Environment completed with the secret files; set variables are never replaced."""
    resolved = dict(environ)
    for name, (variable, _make) in SECRETS.items():
        target = directory / name
        if not resolved.get(variable) and target.is_file():
            resolved[variable] = target.read_text(encoding="utf-8").strip()
    for name, variable in LEGACY_SECRETS.items():
        target = directory / name
        if not resolved.get(variable) and target.is_file():
            resolved[variable] = target.read_text(encoding="utf-8").strip()
    # A packaged installation with no password given and none inherited: the first
    # visitor creates the administrator on screen. An empty value says so; without it
    # the development default would apply. Sources run without secret files: untouched.
    if (directory / "secret_key").is_file():
        resolved.setdefault("INITIAL_ADMIN_PASSWORD", "")
    if not resolved.get("DATABASE_URL") and (directory / "postgres_password").is_file():
        user = resolved.get("POSTGRES_USER") or "mailpilot"
        host = resolved.get("POSTGRES_HOST") or "postgres"
        name = resolved.get("POSTGRES_DB") or "mailpilot"
        password = quote(resolved["POSTGRES_PASSWORD"], safe="")
        resolved["DATABASE_URL"] = f"postgresql+psycopg://{user}:{password}@{host}:5432/{name}"
    return resolved


def credentials(environ: Mapping[str, str], directory: Path) -> str:
    target = directory / "admin_password"
    if not target.is_file():
        if environ.get("INITIAL_ADMIN_PASSWORD"):
            return "Aucun mot de passe initial généré : le compte vient de la configuration."
        return (
            "Aucun mot de passe initial : le compte administrateur se crée à l’écran, "
            "à la première ouverture de MailPilot."
        )
    email = environ.get("INITIAL_ADMIN_EMAIL") or DEFAULT_ADMIN_EMAIL
    return (
        f"Identifiant : {email}\n"
        f"Mot de passe initial : {target.read_text(encoding='utf-8').strip()}\n"
        "Ce mot de passe n’est valable que s’il n’a pas été changé depuis l’installation."
    )


RELOADED = "MAILPILOT_SECRETS_LOADED"


def reload_with_secrets(module: str) -> None:
    """Start a maintenance command again with the installation's secrets in its environment.

    ``docker compose exec backend python -m app.x`` skips the image's entrypoint: without
    this, the command would not know the database password and would open an empty local
    file instead. Call it before importing anything that reads the settings. Outside a
    packaged installation (no secrets directory) it does nothing.
    """
    directory = secrets_directory(os.environ)
    if os.environ.get(RELOADED) or not (directory / "secret_key").is_file():
        return
    environment = {**resolve(os.environ, directory), RELOADED: "1"}
    os.execvpe(sys.executable, [sys.executable, "-m", module, *sys.argv[1:]], environment)


def main(argv: list[str]) -> int:
    directory = secrets_directory(os.environ)
    command = argv[0] if argv else ""
    if command == "init":
        created = generate(directory)
        print(f"Secrets créés : {', '.join(created)}" if created else "Secrets déjà présents.")
        install_tools()
        return 0
    if command == "credentials":
        print(credentials(os.environ, directory))
        return 0
    if command == "run" and len(argv) > 1:
        program = argv[1:]
        os.execvpe(program[0], program, resolve(os.environ, directory))
    print("Usage : python -m app.first_boot init | credentials | run <commande>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
