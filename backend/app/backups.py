"""What the scheduled backups report, and the notice sent when one fails.

The « backup-schedule » service writes a few small files in a volume the application
reads, and only reads: the application holds no access to Docker, to the archives or to
the service. See backend/tools/schedule.sh for what is written.
"""

import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from . import models
from .api.dependencies import require
from .database import settings
from .updates import tell_administrators

router = APIRouter(prefix="/api/v1/system", tags=["system"])

FAILURE_EVENT = "backup_failure_notified"
# The loop writes every thirty seconds; a round lasts four hours at most (ROUND_LIMIT).
HEARTBEAT_SECONDS = 120
ROUND_SECONDS = 4 * 3600 + 300


class BackupDone(BaseModel):
    at: str
    file: str
    size: int


class BackupFailure(BaseModel):
    at: str
    detail: list[str]


class BackupsOut(BaseModel):
    installed: bool  # the service exists on this installation
    alive: bool  # its loop wrote lately, or is in a round
    enabled: bool  # an hour is set
    at: str | None
    keep: int | None
    problem: str  # a setting that could not be read, and what is applied instead
    last: BackupDone | None
    failure: BackupFailure | None


def backup_state(directory: Path, now: float) -> dict[str, Any]:
    def read(name: str) -> list[str]:
        try:
            return (directory / name).read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return []

    def number(value: str) -> bool:
        # isdigit alone accepts « ² », which int() refuses.
        return value.isascii() and value.isdigit() and len(value) < 20

    def fields(lines: list[str]) -> dict[str, str]:
        return dict(line.split("=", 1) for line in lines if "=" in line)

    def age(name: str) -> float | None:
        value = "".join(read(name)).strip()
        return now - int(value) if number(value) else None

    beat, busy = age("heartbeat"), age("running")
    schedule = fields(read("schedule"))
    done = fields(read("last"))
    failed = read("failure")
    at = schedule.get("at", "")
    return {
        "installed": (directory / "heartbeat").exists(),
        "alive": (beat is not None and beat < HEARTBEAT_SECONDS)
        or (busy is not None and busy < ROUND_SECONDS),
        "enabled": at not in ("", "off"),
        "at": at if at not in ("", "off") else None,
        "keep": int(schedule["keep"]) if number(schedule.get("keep", "")) else None,
        "problem": schedule.get("problem", "").strip(),
        "last": {"at": done["at"], "file": done["file"], "size": int(done["size"])}
        if done.get("at") and done.get("file") and number(done.get("size", ""))
        else None,
        # What tar says names files of the document store, whose paths start with an
        # organization's identifier: this state is shown to every organization's
        # administrators, so those lines stay in the service's own log.
        "failure": {
            "at": failed[0][3:].strip(),
            "detail": [line for line in failed[1:] if not line.startswith("tar:")],
        }
        if failed and failed[0].startswith("at=") and failed[0][3:].strip()
        else None,
    }


def notify_failure(
    db: Session, state: dict[str, Any], send: Callable[..., None]
) -> list[dict[str, Any]]:
    """Tell the administrators that the scheduled backup failed: once a day while it does."""
    failure, last = state["failure"], state["last"]
    if not failure:
        return []
    return _tell(db, last, failure["at"][:10], _failed(failure), send)


def notify_stopped(
    db: Session, state: dict[str, Any], today: str, send: Callable[..., None]
) -> list[dict[str, Any]]:
    """Tell them that the service no longer runs: no backup is made, and nothing fails."""
    if not state["installed"] or not state["enabled"] or state["alive"]:
        return []
    what = (
        "Le service des sauvegardes planifiées de MailPilot ne répond plus : aucune "
        "sauvegarde n'est faite. Sur le serveur :\n\n"
        "    docker compose up -d backup-schedule"
    )
    return _tell(db, state["last"], f"stopped-{today}", what, send)


def _failed(failure: dict[str, Any]) -> str:
    return (
        f"La sauvegarde planifiée de MailPilot a échoué ({failure['at']}).\n\n"
        "Ce que la sauvegarde a écrit :\n\n"
        + "\n".join(f"    {line}" for line in failure["detail"])
        + "\n\nElle est tentée à nouveau toutes les heures. Sur le serveur :\n\n"
        "    docker compose logs backup-schedule"
    )


def _tell(
    db: Session,
    last: dict[str, Any] | None,
    key: str,
    what: str,
    send: Callable[..., None],
) -> list[dict[str, Any]]:
    kept = (
        f"La dernière sauvegarde planifiée valide est {last['file']} ({last['at']}). "
        "Elle n'a pas été retirée."
        if last
        else "Aucune sauvegarde planifiée valide n'existe encore sur cette installation."
    )
    body = (
        f"{what}\n\n{kept}\n\n"
        "L'état des sauvegardes se lit dans MailPilot : Paramètres, carte « Sauvegardes ».\n\n"
        "Ce message n'est envoyé qu'une fois par jour tant que le problème dure."
    )
    return tell_administrators(
        db,
        FAILURE_EVENT,
        key,
        "MailPilot : la sauvegarde planifiée ne se fait plus",
        body,
        f"Administrateurs prévenus par e-mail d'un problème de sauvegarde ({key})",
        send,
    )


@router.get("/backups", response_model=BackupsOut)
def backups(user: models.User = Depends(require("system.update"))) -> dict[str, Any]:
    return backup_state(Path(settings.backup_state_directory), time.time())
