"""Choosing a password: the rules, and the links sent by e-mail to choose one.

A link is used once and within its time; only its hash is kept. An invitation lasts
72 hours, a reset one hour. Whatever closes a doubt about a password closes the sessions
opened with the previous one.
"""

import hashlib
import secrets
import unicodedata
from datetime import timedelta

from typing import cast

from sqlalchemy import CursorResult, select, update
from sqlalchemy.orm import Session

from . import models
from .api.dependencies import error
from .database import settings, utcnow
from .security import hash_password, verify_password

HOURS = {"invitation": 72, "reset": 1}


def _plain(text: str) -> str:
    """As compared: without case, accents, spaces or punctuation."""
    letters = unicodedata.normalize("NFKD", text.casefold())
    return "".join(character for character in letters if character.isalnum())


def refuse_guessable(password: str, email: str, full_name: str) -> None:
    """Refuse a password made of the person's name or address: the first thing tried by
    anyone who knows them. It holds for a provisional password too."""
    typed = _plain(password)
    name = _plain(full_name)
    address = _plain(email)
    mailbox = _plain(email.split("@")[0])
    if typed in {address, name, mailbox} or (name and typed in {name * 2, name[::-1]}):
        error(
            "password_too_obvious",
            "Ce mot de passe reprend le nom ou l’adresse du compte : choisissez-en un autre",
            400,
        )


def refuse_obvious(password: str, user: models.User) -> None:
    """Refuse a password anyone who knows the person would try first, and the one they
    already have.

    Its length is checked where it is typed (twelve characters). No rule of composition:
    a long sentence is worth more than a capital and a digit.
    """
    refuse_guessable(password, user.email, user.full_name)
    if verify_password(password, user.password_hash):
        error("password_unchanged", "Choisissez un nouveau mot de passe différent", 400)


def close_sessions(db: Session, user: models.User) -> None:
    """Close what is open for the account: its refresh sessions, and the access tokens
    written until now."""
    user.sessions_closed_at = utcnow()
    db.execute(
        update(models.AuthSession)
        .where(models.AuthSession.user_id == user.id, models.AuthSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )


def set_password(db: Session, user: models.User, password: str, chosen_by_them: bool) -> None:
    """Store the password and close what was opened with the one before."""
    user.password_hash = hash_password(password)
    user.must_change_password = not chosen_by_them
    close_sessions(db, user)
    forget_links(db, user)


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def forget_links(db: Session, user: models.User) -> None:
    """A link still waiting no longer opens anything."""
    db.execute(
        update(models.PasswordLink)
        .where(models.PasswordLink.user_id == user.id, models.PasswordLink.used_at.is_(None))
        .values(used_at=utcnow())
    )


def new_link(
    db: Session,
    user: models.User,
    purpose: str,
    created_by: models.User | None = None,
    replaces: bool = True,
) -> str:
    """A fresh link for the account. Returns its secret, which is kept nowhere.

    Asked by an administrator it takes the place of any still waiting. Asked by a visitor
    it does not: a stranger who knows an address must not be able to cancel an invitation.
    """
    if replaces:
        forget_links(db, user)
    secret = secrets.token_urlsafe(32)
    db.add(
        models.PasswordLink(
            user_id=user.id,
            purpose=purpose,
            token_hash=_hash(secret),
            expires_at=utcnow() + timedelta(hours=HOURS[purpose]),
            created_by_id=created_by.id if created_by else None,
        )
    )
    return secret


def link_of(db: Session, secret: str) -> tuple[models.PasswordLink, models.User] | None:
    """The link and its account while it still opens something: never used, in time, and
    for an account that may sign in."""
    link = db.scalar(
        select(models.PasswordLink).where(models.PasswordLink.token_hash == _hash(secret))
    )
    if not link or link.used_at or link.expires_at <= utcnow():
        return None
    user = db.get(models.User, link.user_id)
    if not user or not user.is_active or user.is_service:
        return None
    return link, user


def use(db: Session, link: models.PasswordLink) -> bool:
    """Mark the link used; False when somebody used it first. One statement decides, so
    two uses at the same instant cannot both pass, on any database."""
    taken = cast(
        CursorResult,
        db.execute(
            update(models.PasswordLink)
            .where(models.PasswordLink.id == link.id, models.PasswordLink.used_at.is_(None))
            .values(used_at=utcnow())
        ),
    )
    return taken.rowcount == 1


def address_of(secret: str) -> str:
    """Where the link leads. The secret sits after the « # »: a browser sends that part
    to no server, so it is in no access log and in no Referer header."""
    # Several addresses may be allowed to call the API: the first is the one people use.
    origin = settings.frontend_origin.split(",")[0].strip().rstrip("/")
    return f"{origin}/reset-password#token={secret}"


def letter(
    purpose: str,
    user: models.User,
    organization: str,
    secret: str,
    asked_by: models.User | None = None,
) -> tuple[str, str]:
    """Subject and body of the message that carries a link."""
    link = address_of(secret)
    if purpose == "invitation":
        inviter = asked_by.full_name if asked_by else "Un administrateur"
        return (
            f"Votre compte MailPilot — {organization}",
            f"Bonjour {user.full_name},\n\n"
            f"{inviter} vous a créé un compte sur MailPilot, l’outil avec lequel "
            f"{organization} traite ses dossiers reçus par e-mail.\n\n"
            f"Pour choisir votre mot de passe, ouvrez ce lien :\n\n{link}\n\n"
            f"Vous vous connecterez ensuite avec votre adresse {user.email}.\n\n"
            "Ce lien est valable 72 heures et ne sert qu’une fois. Passé ce délai, "
            f"demandez-en un nouveau à {inviter}. Personne ne vous demandera jamais votre "
            "mot de passe.\n",
        )
    return (
        "MailPilot — choisir un nouveau mot de passe",
        f"Bonjour {user.full_name},\n\n"
        "Une demande de nouveau mot de passe a été faite pour votre compte MailPilot. "
        f"Pour le choisir, ouvrez ce lien :\n\n{link}\n\n"
        "Ce lien est valable une heure et ne sert qu’une fois. Si vous n’êtes pas à "
        "l’origine de cette demande, ignorez ce message : votre mot de passe ne change pas.\n",
    )
