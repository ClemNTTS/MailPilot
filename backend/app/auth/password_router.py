"""Choosing a password from a link received by e-mail: forgotten, or never chosen yet.

Reached without an account. Nothing here says whether an address has an account: asking
for a link always answers the same, and a link that opens nothing is refused the same way
whether it was used, has expired or never existed.
"""

import logging
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import Connection, Engine, select
from sqlalchemy.orm import Session

from .. import models, passwords, sender
from ..api.dependencies import error
from ..database import get_db, utcnow
from ..services import audit

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
logger = logging.getLogger("mailpilot.passwords")

# One request per account in this time actually sends a message: asking again and again
# for somebody else's address does not fill their mailbox.
ONE_LETTER_EVERY = timedelta(minutes=2)
LETTERS_PER_HOUR = 3


class OkOut(BaseModel):
    ok: bool


class OptionsOut(BaseModel):
    # The sign-in screen offers « Mot de passe oublié » only where a link can be sent.
    password_reset: bool


@router.get("/options", response_model=OptionsOut)
def options(db: Session = Depends(get_db)) -> dict:
    row = db.scalar(
        select(models.OrganizationSettings.id)
        .where(
            models.OrganizationSettings.sender_host.is_not(None),
            models.OrganizationSettings.sender_from_address.is_not(None),
        )
        .limit(1)
    )
    return {"password_reset": row is not None}


class ForgotIn(BaseModel):
    email: EmailStr


def send_reset_link(bind: Engine | Connection, email: str) -> None:
    """Send a reset link if the address has an account that may sign in.

    Run once the answer has left: neither what it does nor how long it takes can say
    whether the account exists. A link already waiting stays valid, so a stranger who
    knows an address cannot cancel an invitation, and the letters to one account are
    counted, so they cannot fill its mailbox either.
    """
    with Session(bind) as db:
        user = db.scalar(select(models.User).where(models.User.email == email))
        if not user or not user.is_active or user.is_service:
            return
        account = sender.sender_of(db, user.organization_id)
        asked = list(
            db.scalars(
                select(models.PasswordLink.created_at).where(
                    models.PasswordLink.user_id == user.id,
                    models.PasswordLink.created_by_id.is_(None),
                    models.PasswordLink.created_at > utcnow() - timedelta(hours=1),
                )
            )
        )
        recent = any(when > utcnow() - ONE_LETTER_EVERY for when in asked)
        if not account or recent or len(asked) >= LETTERS_PER_HOUR:
            return
        secret = passwords.new_link(db, user, "reset", replaces=False)
        organization = db.get(models.Organization, user.organization_id)
        subject, text = passwords.letter(
            "reset", user, organization.name if organization else "", secret
        )
        audit(
            db,
            user.organization_id,
            "password_reset_requested",
            "user",
            user.id,
            "Lien de nouveau mot de passe demandé depuis l’écran de connexion",
        )
        db.commit()
    try:
        sender.send(account, [email], subject, text)
    except Exception as failure:
        logger.warning("password link not sent: %s", sender.failure_kind(failure))


@router.post("/password/forgot", response_model=OkOut)
def forgot_password(
    body: ForgotIn,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
) -> dict:
    """Ask for a reset link. The answer is always the same, and is given before anything
    is looked up."""
    background.add_task(send_reset_link, db.get_bind(), body.email)
    return {"ok": True}


class LinkIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)


class LinkOut(BaseModel):
    purpose: Literal["invitation", "reset"]
    email: str
    full_name: str


def opened(db: Session, token: str) -> tuple[models.PasswordLink, models.User]:
    found = passwords.link_of(db, token)
    if not found:
        error(
            "password_link_invalid",
            "Ce lien n’est plus valable : il a déjà servi ou il a expiré",
            400,
        )
    return found


@router.post("/password/link", response_model=LinkOut)
def read_link(body: LinkIn, db: Session = Depends(get_db)) -> dict:
    """Whose password the link lets choose, while it still opens something."""
    link, user = opened(db, body.token)
    return {"purpose": link.purpose, "email": user.email, "full_name": user.full_name}


class ResetIn(LinkIn):
    new_password: str = Field(min_length=12, max_length=200)


@router.post("/password/reset", response_model=OkOut)
def choose_password(body: ResetIn, db: Session = Depends(get_db)) -> dict:
    """Choose the password the link was sent for. The link then opens nothing, and every
    session of the account is closed: the person signs in with the new password."""
    link, user = opened(db, body.token)
    passwords.refuse_obvious(body.new_password, user)
    if not passwords.use(db, link):
        opened(db, "used at the same instant by somebody else")
    passwords.set_password(db, user, body.new_password, chosen_by_them=True)
    audit(
        db,
        user.organization_id,
        "password_set_from_link",
        "user",
        user.id,
        "Mot de passe choisi depuis un lien reçu par e-mail",
        user_id=user.id,
        after={"purpose": link.purpose},
    )
    db.commit()
    return {"ok": True}
