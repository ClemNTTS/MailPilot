"""First run: the administrator is created on screen, then guided to a working install.

Until a person has an account, whoever reaches the application from its own network may
create the first one: that is the point. From anywhere else the screen stays closed until
``SETUP_TOKEN`` is set, so that a server strangers can reach before its owner does is not
theirs for the taking. Once an account exists these routes refuse for good.
"""

import secrets
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import ai_config, models, schemas
from ..api.dependencies import error, require, tenant_item
from ..auth.router import issue_tokens
from ..database import get_db, settings, utcnow
from .. import demo
from ..demo import EXAMPLE_MAILBOX, removal
from ..security import cipher, hash_password
from ..services import audit
from ..visitor import (
    declared_origins,
    from_the_owners_network,
    only_the_address_is_wrong,
    served_locally,
)

router = APIRouter(prefix="/api/v1", tags=["setup"])

# A load whose worker died is taken again by another one (see app/workers.py). Past that
# moment and still silent, it is lost.
DEMO_STALE_AFTER = timedelta(seconds=settings.task_redelivery_after_seconds + 600)
DEMO_EVENTS = {
    "demo_load_requested": "running",
    "demo_loaded": "done",
    "demo_load_failed": "failed",
    "demo_removed": "removed",
}


class SetupIn(BaseModel):
    organization_name: str = Field(default="", max_length=200)
    full_name: str = Field(min_length=1, max_length=200)
    email: EmailStr
    password: str = Field(min_length=12, max_length=200)
    setup_token: str = ""


class SetupStatusOut(BaseModel):
    needs_setup: bool
    token_required: bool
    locked: bool
    # The addresses the first account is created from ; empty when any will do.
    open_at: list[str]


class DemoStateOut(BaseModel):
    state: Literal["idle", "running", "done", "failed", "removed"]
    detail: str | None


class ChecklistOut(BaseModel):
    ai_engine: bool
    mailbox: bool
    cases: int
    demo: DemoStateOut
    examples_available: bool


def needs_setup(db: Session) -> bool:
    people = select(models.User.id).where(models.User.is_service.is_(False)).limit(1)
    return db.scalar(people) is None


def closed_to(request: Request) -> bool:
    """No code was set and this visitor is not on the installation's own network."""
    return not settings.setup_token and not from_the_owners_network(request)


def addresses_to_open(request: Request) -> list[str]:
    """Where the first account is created from, when the address of the page is judged.

    Told to a visitor of the installation's own network only: to anyone else they are
    names and addresses of a network that is not theirs.
    """
    judged = not settings.setup_token and settings.frontend_reports_peer and served_locally()
    return declared_origins() if judged and not closed_to(request) else []


@router.get("/setup", response_model=SetupStatusOut)
def setup_status(request: Request, db: Session = Depends(get_db)) -> dict:
    waiting = needs_setup(db)
    return {
        "needs_setup": waiting,
        "token_required": waiting and bool(settings.setup_token),
        "locked": waiting and closed_to(request),
        "open_at": addresses_to_open(request) if waiting else [],
    }


@router.post("/setup", response_model=schemas.UserOut, status_code=201)
def create_first_account(
    body: SetupIn, request: Request, response: Response, db: Session = Depends(get_db)
) -> models.User:
    # The row lock makes two simultaneous first visitors queue; the loser sees an account.
    organization = db.scalar(select(models.Organization).limit(1).with_for_update())
    if organization is None or not needs_setup(db):
        error("setup_already_done", "MailPilot est déjà installé. Connectez-vous.", 409)
    if closed_to(request) and only_the_address_is_wrong(request):
        error(
            "setup_wrong_address",
            "Le premier compte se crée depuis l’adresse déclarée de MailPilot, pas depuis "
            "celle-ci.",
            403,
        )
    if closed_to(request):
        error(
            "setup_needs_token",
            "Le premier compte ne se crée pas depuis cette adresse sans code d’installation "
            "(SETUP_TOKEN).",
            403,
        )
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
    state = DEMO_EVENTS[event.event_type] if event else "idle"
    if state in {"idle", "removed"}:
        # Loaded from the command line, which leaves no such event: the inbox says it.
        loaded = db.scalar(
            select(models.Mailbox.id)
            .where(
                models.Mailbox.organization_id == organization_id,
                models.Mailbox.is_example.is_(True),
            )
            .limit(1)
        )
        return {"state": "done" if loaded else state, "detail": None}
    assert event is not None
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


@router.get("/setup/checklist", response_model=ChecklistOut)
def checklist(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    """What a new installation still needs before it processes its first real e-mail."""
    organization_id = user.organization_id
    mailboxes = db.scalar(
        select(func.count(models.Mailbox.id)).where(
            models.Mailbox.organization_id == organization_id,
            models.Mailbox.is_example.is_(False),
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
        "examples_available": demo.mail_catcher_reachable(),
    }


class ExampleMailboxIn(BaseModel):
    case_type_id: str


@router.post("/demo/mailbox", response_model=schemas.MailboxOut)
def example_mailbox(
    body: ExampleMailboxIn,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> models.Mailbox:
    """The examples' inbox, made or put back as it must be. The only way to get one:
    its settings are fixed here, so that it never fetches nor writes to a real server."""
    demo.refuse_without_mail_catcher()
    case_type = tenant_item(db, models.CaseType, body.case_type_id, user)
    item = db.scalar(
        select(models.Mailbox)
        .where(
            models.Mailbox.organization_id == user.organization_id,
            models.Mailbox.is_example.is_(True),
        )
        .order_by(models.Mailbox.created_at, models.Mailbox.id)
        .limit(1)
    )
    if item is None:
        try:
            password = cipher().encrypt(b"demo-local-only").decode()
        except RuntimeError:
            error("configuration_error", "FERNET_KEY doit être configurée", 503)
        item = models.Mailbox(
            organization_id=user.organization_id, is_example=True, encrypted_password=password
        )
        db.add(item)
    for key, value in EXAMPLE_MAILBOX.items():
        setattr(item, key, value)
    item.case_type_id = case_type.id
    db.flush()
    audit(
        db,
        user.organization_id,
        "example_mailbox_prepared",
        "mailbox",
        item.id,
        "Boîte des exemples préparée",
        user_id=user.id,
    )
    db.commit()
    return item


@router.post("/demo/load", status_code=202, response_model=DemoStateOut)
def load_demo(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    # Without an AI engine the examples are read by fixed rules: see ai_config.for_case.
    demo.refuse_without_mail_catcher()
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


class ExamplesRemoved(BaseModel):
    state: str
    detail: str | None
    removed: dict[str, int]


@router.post("/demo/remove", response_model=ExamplesRemoved)
def remove_demo(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    """Take the examples away: their inbox, their cases, what the loader imported."""
    if demo_state(db, user.organization_id)["state"] == "running":
        error("demo_load_running", "Les exemples sont déjà en cours de chargement.", 409)
    try:
        removed, documents = removal.remove_examples(db, user.organization_id)
    except IntegrityError:
        # A pipeline wrote on an example case meanwhile: nothing was removed.
        db.rollback()
        error("demo_busy", "Un exemple est encore en cours de traitement. Réessayez.", 409)
    audit(
        db,
        user.organization_id,
        "demo_removed",
        "organization",
        user.organization_id,
        f"Exemples retirés : {removed['cases']} dossiers, {removed['emails']} e-mails, "
        f"{removed['documents']} pièces jointes",
        user_id=user.id,
        after=removed,
    )
    db.commit()
    removal.forget_documents(documents)
    return {"state": "removed", "detail": None, "removed": removed}
