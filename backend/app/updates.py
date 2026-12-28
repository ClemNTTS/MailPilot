"""Tells an administrator when a newer MailPilot has been published.

The application never updates itself: that would require handing it the Docker socket,
which is root on the host. It only compares its version with the latest published one
and shows the commands to run. The check sends nothing but an anonymous request and can
be turned off with ``UPDATE_CHECK_ENABLED=false`` (isolated networks).
"""

import json
import re
import time
from collections.abc import Callable
from importlib import metadata
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from redis import Redis
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .api.dependencies import require, error
from .database import get_db, settings, utcnow
from .permissions import roles_granting
from .services import audit

router = APIRouter(prefix="/api/v1/system", tags=["system"])

CACHE_KEY = "mailpilot:latest-release"
UPDATE_COMMANDS = [
    "docker compose --profile tools run --rm backup",
    "docker compose pull",
    "docker compose up -d",
]


# The three things an update does, in order, and the line the updater writes when it
# starts each one (backend/tools/update.sh): how far it went is read from its log.
UPDATE_STEPS = (
    ("backup", "Sauvegarde complète"),
    ("images", "Téléchargement des images"),
    ("restart", "Redémarrage de l'application"),
)


class UpdateStepOut(BaseModel):
    key: Literal["backup", "images", "restart"]
    status: Literal["pending", "running", "done", "failed"]


class SelfUpdateOut(BaseModel):
    installed: bool
    pinned: bool
    available: bool
    state: str  # what the updater wrote: idle, running, done or failed
    requested: bool
    log: list[str]
    # Empty when no update ever ran here; otherwise where the last one is, or stopped.
    steps: list[UpdateStepOut]


class VersionOut(BaseModel):
    current: str
    check_enabled: bool
    latest: str | None
    update_available: bool
    release_url: str | None
    published_at: str | None
    commands: list[str]
    checked_at: str
    self_update: SelfUpdateOut


class UpdateRequestedOut(BaseModel):
    self_update: SelfUpdateOut


def current_version() -> str:
    try:
        return metadata.version("mailpilot-api")
    except metadata.PackageNotFoundError:
        return "0.0.0"


def parse(version: str) -> tuple[int, ...] | None:
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", version.strip())
    return tuple(int(part) for part in match.groups()) if match else None


def is_newer(candidate: str, current: str) -> bool:
    new, old = parse(candidate), parse(current)
    return bool(new and old and new > old)


def fetch_latest(get: Callable[..., httpx.Response] = httpx.get) -> dict[str, Any]:
    response = get(
        f"https://api.github.com/repos/{settings.update_repository}/releases/latest",
        headers={"accept": "application/vnd.github+json", "user-agent": "MailPilot"},
        timeout=5,
    )
    response.raise_for_status()
    body = response.json()
    return {
        "version": str(body["tag_name"]).removeprefix("v"),
        "url": body.get("html_url"),
        "published_at": body.get("published_at"),
    }


def latest_release(
    fetch: Callable[[], dict[str, Any]] = fetch_latest, cache: Any | None = None
) -> dict[str, Any] | None:
    """The latest published release, asked at most twice a day; ``None`` when unknown."""
    try:
        cache = cache or Redis.from_url(settings.redis_url, socket_timeout=2)
        stored = cache.get(CACHE_KEY)
        if isinstance(stored, (bytes, str)) and stored:
            return json.loads(stored) or None
    except Exception:
        cache = None
    try:
        release: dict[str, Any] | None = fetch()
    except Exception:
        release = None
    if cache is not None:
        try:
            # A failure is remembered for an hour so an offline site is not slowed down.
            cache.set(CACHE_KEY, json.dumps(release or {}), ex=43_200 if release else 3_600)
        except Exception:
            pass
    return release


def status(release: dict[str, Any] | None, current: str, enabled: bool = True) -> dict[str, Any]:
    available = bool(release and is_newer(release["version"], current))
    return {
        "current": current,
        "check_enabled": enabled,
        "latest": release["version"] if release else None,
        "update_available": available,
        "release_url": release.get("url") if release else None,
        "published_at": release.get("published_at") if release else None,
        "commands": UPDATE_COMMANDS if available else [],
        "checked_at": utcnow().isoformat(),
    }


NOTIFIED_EVENT = "system_update_notified"


def notice(release: dict[str, Any], current: str, self_update: bool) -> tuple[str, str]:
    how = (
        "Un administrateur peut la lancer depuis MailPilot : Paramètres, carte « Version », "
        "bouton « Mettre à jour ». Une sauvegarde complète est écrite avant le redémarrage."
        if self_update
        else "Sur le serveur, dans le dossier d'installation :\n\n"
        + "\n".join(f"    {command}" for command in UPDATE_COMMANDS)
        + "\n\nLa première commande écrit une sauvegarde complète. Si MAILPILOT_VERSION est fixé "
        "dans .env, changez d'abord sa valeur."
    )
    return (
        f"MailPilot {release['version']} est disponible",
        f"Votre installation utilise MailPilot {current}. La version {release['version']} "
        f"vient d'être publiée.\n\n{how}\n\n"
        "Les notes de version indiquent si le fichier docker-compose.yml doit aussi être "
        f"retéléchargé :\n{release.get('url') or ''}\n\n"
        "Ce message n'est envoyé qu'une fois par version, aux administrateurs.",
    )


def notify_administrators(
    db: Session,
    release: dict[str, Any] | None,
    current: str,
    send: Callable[..., None],
    self_update: bool = False,
) -> list[dict[str, Any]]:
    """E-mail each organization's administrators once per published version.

    The audit trail is the memory: an organization already told about a version is not
    told again, and one whose mailbox failed is retried at the next check.
    """
    if not release or not is_newer(release["version"], current):
        return []
    subject, body = notice(release, current, self_update)
    return tell_administrators(
        db,
        NOTIFIED_EVENT,
        release["version"],
        subject,
        body,
        f"Administrateurs prévenus par e-mail de la version {release['version']}",
        send,
    )


def tell_administrators(
    db: Session,
    event_type: str,
    entity_id: str,
    subject: str,
    body: str,
    summary: str,
    send: Callable[..., None],
) -> list[dict[str, Any]]:
    """E-mail each organization's administrators once about one thing.

    The audit trail is the memory: an organization already told (same event, same
    entity) is not told again, and one whose mailbox failed is retried the next time.
    """
    from . import sender as application_sender

    results = []
    for organization in db.scalars(select(models.Organization)).all():
        if db.scalar(
            select(models.AuditEvent.id).where(
                models.AuditEvent.organization_id == organization.id,
                models.AuditEvent.event_type == event_type,
                models.AuditEvent.entity_id == entity_id,
            )
        ):
            continue
        recipients = list(
            db.scalars(
                select(models.User.email).where(
                    models.User.organization_id == organization.id,
                    models.User.role.in_(roles_granting(db, organization.id, "system.update")),
                    models.User.is_active.is_(True),
                    models.User.is_service.is_(False),
                )
            )
        )
        # Any mailbox of the organization can carry the notice; a connected one first.
        mailbox = db.scalar(
            select(models.Mailbox)
            .where(models.Mailbox.organization_id == organization.id)
            .order_by((models.Mailbox.status == "connected").desc(), models.Mailbox.created_at)
        )
        outcome = {"organization": organization.slug, "recipients": len(recipients)}
        # The application's own address when it has one; else it borrows a mailbox.
        own_address = application_sender.is_configured(db, organization.id)
        if not recipients or not (own_address or mailbox):
            # No way to write to them: the banner in the application remains.
            results.append({**outcome, "status": "skipped"})
            continue
        try:
            try:
                if not own_address:
                    raise LookupError("no address of its own")
                application_sender.send_application_mail(
                    db, organization.id, recipients, subject, body
                )
            except Exception:
                # Its own address is missing or broken: the notice still has to arrive.
                if not mailbox:
                    raise
                send(db, mailbox, recipients, subject, body)
        except Exception as exc:
            results.append({**outcome, "status": "failed", "error": type(exc).__name__})
            continue
        audit(db, organization.id, event_type, "system", entity_id, summary)
        db.commit()
        results.append({**outcome, "status": "sent"})
    return results


def update_steps(state: str, requested: bool, lines: list[str]) -> list[dict[str, str]]:
    """Where an update is among its three steps, from the state and the log it wrote."""
    keys = [key for key, _ in UPDATE_STEPS]
    if requested:
        # Asked for and not started: the log on disk is the one of the update before.
        return [{"key": key, "status": "pending"} for key in keys]
    if state not in {"running", "done", "failed"}:
        return []
    if state == "done":
        return [{"key": key, "status": "done"} for key in keys]
    written = {line.strip() for line in lines}
    reached = max((i for i, (_, marker) in enumerate(UPDATE_STEPS) if marker in written), default=0)
    return [
        {"key": key, "status": "done" if i < reached else state if i == reached else "pending"}
        for i, key in enumerate(keys)
    ]


def self_update_state(directory: Path, now: float, image_tag: str) -> dict[str, Any]:
    """What the optional updater container reports through the folder it shares.

    The application holds no Docker access. It can only drop a request file; the updater,
    the one container given the Docker socket, performs a single fixed sequence: back up
    the database, pull the images, restart the application services.
    """

    def read(name: str) -> str:
        try:
            return (directory / name).read_text(encoding="utf-8", errors="replace").strip()
        except OSError:
            return ""

    heartbeat = read("heartbeat")
    installed = heartbeat.isdigit() and now - int(heartbeat) < 60
    pinned = image_tag != "latest"
    state = read("status") or "idle"
    requested = (directory / "request").exists()
    lines = read("log").splitlines()
    return {
        "installed": installed,
        # A pinned version would be pulled again unchanged: the pin is edited in .env.
        "pinned": pinned,
        "available": installed and not pinned,
        "state": state,
        "requested": requested,
        "log": lines[-15:],
        "steps": update_steps(state, requested, lines),
    }


def _self_update() -> dict[str, Any]:
    return self_update_state(
        Path(settings.self_update_directory), time.time(), settings.mailpilot_image_tag
    )


@router.get("/version", response_model=VersionOut)
def version(user: models.User = Depends(require("system.update"))) -> dict[str, Any]:
    if not settings.update_check_enabled or settings.extraction_provider == "deterministic":
        result = status(None, current_version(), enabled=False)
    else:
        result = status(latest_release(), current_version())
    return {**result, "self_update": _self_update()}


@router.post("/update", status_code=202, response_model=UpdateRequestedOut)
def request_update(
    user: models.User = Depends(require("system.update")), db: Session = Depends(get_db)
) -> dict[str, Any]:
    if user.is_service:
        error("unauthorized_action", "Action réservée à un administrateur connecté", 403)
    state = _self_update()
    if not state["installed"]:
        error(
            "self_update_unavailable",
            "La mise à jour depuis l’application n’est pas activée sur cette installation "
            "(profil « self-update »).",
            409,
        )
    if state["pinned"]:
        error(
            "self_update_pinned",
            "La version est fixée par MAILPILOT_VERSION : modifiez-la dans .env sur le serveur.",
            409,
        )
    if state["state"] == "running" or state["requested"]:
        error("self_update_running", "Une mise à jour est déjà en cours.", 409)
    audit(
        db,
        user.organization_id,
        "system_update_requested",
        "system",
        "mailpilot",
        f"Mise à jour demandée depuis la version {current_version()}",
        user_id=user.id,
    )
    db.commit()
    (Path(settings.self_update_directory) / "request").write_text(
        utcnow().isoformat(), encoding="utf-8"
    )
    return {"self_update": _self_update()}
