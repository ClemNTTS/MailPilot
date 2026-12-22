"""First run: the administrator is created on screen, then guided to a working install.

Until a person has an account, anyone who reaches the application may create the first
one: that is the point, and why ``SETUP_TOKEN`` exists for a server strangers can reach
before its owner does. Once an account exists these routes refuse for good.
"""

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import ai_config, models, schemas
from ..api.dependencies import error, require
from ..auth.router import issue_tokens
from ..database import get_db, settings, utcnow
from ..security import hash_password
from ..services import audit

router = APIRouter(prefix="/api/v1", tags=["setup"])

DEMO_MAILBOX = "Démonstration Mailpit"
# A load that has said nothing for this long died with its worker.
DEMO_STALE_AFTER = timedelta(minutes=45)
DEMO_EVENTS = {
    "demo_load_requested": "running",
    "demo_loaded": "done",
    "demo_load_failed": "failed",
}


class SetupIn(BaseModel):
    organization_name: str = Field(default="", max_length=200)
    full_name: str = Field(min_length=1, max_length=200)
    email: EmailStr
    password: str = Field(min_length=12, max_length=200)
    setup_token: str = ""


def needs_setup(db: Session) -> bool:
    people = select(models.User.id).where(models.User.is_service.is_(False)).limit(1)
    return db.scalar(people) is None


@router.get("/setup")
def setup_status(db: Session = Depends(get_db)) -> dict:
    waiting = needs_setup(db)
    return {"needs_setup": waiting, "token_required": waiting and bool(settings.setup_token)}


@router.post("/setup", response_model=schemas.UserOut, status_code=201)
def create_first_account(
    body: SetupIn, response: Response, db: Session = Depends(get_db)
) -> models.User:
    # The row lock makes two simultaneous first visitors queue; the loser sees an account.
    organization = db.scalar(select(models.Organization).limit(1).with_for_update())
    if organization is None or not needs_setup(db):
        error("setup_already_done", "MailPilot est déjà installé. Connectez-vous.", 409)
    if settings.setup_token and not secrets.compare_digest(
        body.setup_token.strip().encode(), settings.setup_token.encode()
    ):
        error("invalid_setup_token", "Le code d’installation est incorrect.", 403)
    name = body.organization_name.strip()
    if name:
        organization.name = name
    user = models.User(
        organization_id=organization.id,
        email=body.email.strip().lower(),
        full_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role="admin",
    )
    db.add(user)
    db.flush()
    issue_tokens(response, user, db)
    audit(
        db,
        organization.id,
        "first_account_created",
        "user",
        user.id,
        "Compte administrateur créé au premier lancement",
        user_id=user.id,
    )
    db.commit()
    return user


def demo_state(db: Session, organization_id: str) -> dict:
    event = db.scalar(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.organization_id == organization_id,
            models.AuditEvent.event_type.in_(DEMO_EVENTS),
        )
        .order_by(models.AuditEvent.created_at.desc(), models.AuditEvent.id.desc())
        .limit(1)
    )
    if event is None:
        # Loaded from the command line, which leaves no such event.
        loaded = db.scalar(
            select(models.Mailbox.id)
            .where(
                models.Mailbox.organization_id == organization_id,
                models.Mailbox.name == DEMO_MAILBOX,
            )
            .limit(1)
        )
        return {"state": "done" if loaded else "idle", "detail": None}
    state = DEMO_EVENTS[event.event_type]
    if state == "running":
        started = event.created_at
        if started.tzinfo is None:
            started = started.replace(tzinfo=utcnow().tzinfo)
        if utcnow() - started > DEMO_STALE_AFTER:
            return {"state": "failed", "detail": "Le chargement s’est interrompu."}
    return {"state": state, "detail": event.message if state == "failed" else None}


def engine_ready(db: Session, organization_id: str) -> bool:
    config = ai_config.for_organization(db, organization_id)
    return bool(config.usable or config.kind == "deterministic")


@router.get("/setup/checklist")
def checklist(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    """What a new installation still needs before it processes its first real e-mail."""
    organization_id = user.organization_id
    mailboxes = db.scalar(
        select(func.count(models.Mailbox.id)).where(
            models.Mailbox.organization_id == organization_id,
            models.Mailbox.name != DEMO_MAILBOX,
        )
    )
    cases = db.scalar(
        select(func.count(models.Case.id)).where(models.Case.organization_id == organization_id)
    )
    return {
        "ai_engine": engine_ready(db, organization_id),
        "mailbox": bool(mailboxes),
        "cases": cases or 0,
        "demo": demo_state(db, organization_id),
    }


@router.post("/demo/load", status_code=202)
def load_demo(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    if not engine_ready(db, user.organization_id):
        error(
            "demo_needs_ai_engine",
            "Choisissez d’abord un moteur d’IA : sans lui, les exemples ne peuvent pas être lus.",
            409,
        )
    if demo_state(db, user.organization_id)["state"] == "running":
        error("demo_load_running", "Les exemples sont déjà en cours de chargement.", 409)
    audit(
        db,
        user.organization_id,
        "demo_load_requested",
        "organization",
        user.organization_id,
        "Chargement des exemples demandé",
        user_id=user.id,
    )
    db.commit()
    from ..workers import load_demonstration

    load_demonstration.delay(user.id)
    return {"state": "running", "detail": None}
