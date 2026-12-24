from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, passwords, schemas, sender
from ..api.dependencies import require, error, paginate, tenant_item
from ..database import get_db
from ..permissions import permissions_of, role_permissions, roles_granting
from ..roles.router import role_names
from ..security import hash_password
from ..services import audit

router = APIRouter(prefix="/api/v1/users", tags=["users"])


def _grantable(db: Session, user: models.User, role: str) -> None:
    """The role exists in the organization and gives nothing its giver does not hold."""
    if role not in role_names(db, user.organization_id):
        error("unknown_role", "Ce rôle n’existe pas", 422)
    if role_permissions(db, user.organization_id, role) - permissions_of(user):
        error(
            "permission_beyond_own",
            "Vous ne pouvez pas donner un rôle qui a plus de droits que vous",
            403,
        )


@router.get("", response_model=schemas.UserPage)
def users(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    statement = (
        select(models.User)
        .where(
            models.User.organization_id == user.organization_id,
            models.User.is_service.is_(False),
        )
        .order_by(models.User.full_name)
    )
    return paginate(db, statement, page, page_size)


@router.get("/assignable", response_model=schemas.AssignableUsers)
def assignable_users(
    purpose: Literal["decisions", "problems"] | None = Query(None, alias="for"),
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
) -> dict:
    """Who work can be given to. Names and roles only: the directory stays with admins.

    A decision only goes to someone who may take it: `?for=decisions` leaves operators out.
    """
    needed = "decisions.decide" if purpose == "decisions" else "incidents.handle"
    roles = roles_granting(db, user.organization_id, needed)
    items = db.scalars(
        select(models.User).where(
            models.User.organization_id == user.organization_id,
            models.User.is_active.is_(True),
            models.User.is_service.is_(False),
            models.User.role.in_(roles),
        )
    ).all()
    return {"items": sorted(items, key=lambda item: (item.full_name.casefold(), item.id))}


@router.post("", response_model=schemas.UserOut)
def create_user(
    body: schemas.UserIn,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> models.User:
    _grantable(db, user, body.role)
    # An address is unique across the installation, not per organization.
    existing = db.scalar(select(models.User.id).where(models.User.email == body.email))
    if existing:
        error("user_email_already_exists", "Cette adresse e-mail est déjà utilisée", 409)
    if body.password:
        passwords.refuse_guessable(body.password, body.email, body.full_name)
    account = None if body.password else sender.sender_of(db, user.organization_id)
    if not body.password and not account:
        error(
            "password_required",
            "Sans compte d’envoi de l’application, donnez un mot de passe provisoire",
            422,
        )
    item = models.User(
        organization_id=user.organization_id,
        email=body.email,
        full_name=body.full_name,
        role=body.role,
        # Invited: no password until the person chooses one. Else a provisional one,
        # which they change before anything else.
        password_hash=hash_password(body.password) if body.password else models.NO_PASSWORD,
        must_change_password=bool(body.password),
    )
    db.add(item)
    db.flush()
    if account:
        _send_link(db, account, item, "invitation", user)
    audit(
        db,
        user.organization_id,
        "user_created",
        "user",
        item.id,
        "Utilisateur créé",
        user_id=user.id,
        after={"role": item.role, "invited": bool(account)},
    )
    db.commit()
    return item


def _send_link(
    db: Session,
    account: sender.Sender,
    item: models.User,
    purpose: str,
    asked_by: models.User,
) -> None:
    """E-mail the account a link to choose its password. Nothing is kept if it cannot
    leave: an invitation nobody received would be an account nobody can open."""
    secret = passwords.new_link(db, item, purpose, asked_by)
    organization = db.get(models.Organization, item.organization_id)
    subject, body = passwords.letter(
        purpose, item, organization.name if organization else "", secret, asked_by
    )
    try:
        sender.send(account, [item.email], subject, body)
    except Exception:
        db.rollback()
        error(
            "password_link_not_sent",
            "Le message n’a pas pu être envoyé : vérifiez le compte d’envoi dans Paramètres",
            502,
        )


class PasswordOptions(BaseModel):
    # The application can e-mail a link to choose a password: invitations and resets.
    links: bool


@router.get("/password-options", response_model=PasswordOptions)
def password_options(
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    return {"links": sender.is_configured(db, user.organization_id)}


class PasswordLinkSent(BaseModel):
    purpose: Literal["invitation", "reset"]
    valid_hours: int


@router.post("/{user_id}/password-link", response_model=PasswordLinkSent)
def send_password_link(
    user_id: str,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    """E-mail the account a single-use link to choose a new password, and close its
    sessions. An account still waiting for its invitation receives a new invitation."""
    item = tenant_item(db, models.User, user_id, user)
    if item.is_service or not item.is_active:
        error("not_found", "Ressource introuvable", 404)
    if item.id == user.id:
        error(
            "own_password_elsewhere",
            "Changez votre propre mot de passe depuis Paramètres",
            400,
        )
    if role_permissions(db, user.organization_id, item.role) - permissions_of(user):
        error(
            "permission_beyond_own",
            "Ce compte a plus de droits que vous : vous ne pouvez pas le modifier",
            403,
        )
    account = sender.sender_of(db, user.organization_id)
    if not account:
        error(
            "password_link_unavailable",
            "Réglez d’abord le compte d’envoi de l’application dans Paramètres",
            409,
        )
    purpose = "invitation" if item.invitation_pending else "reset"
    _send_link(db, account, item, purpose, user)
    if purpose == "reset":
        # Asked because the password is lost or no longer trusted: it stops working now,
        # not when the link is used.
        item.password_hash = models.PASSWORD_WITHDRAWN
        item.must_change_password = False
    passwords.close_sessions(db, item)
    audit(
        db,
        user.organization_id,
        "password_link_sent",
        "user",
        item.id,
        "Lien de choix du mot de passe envoyé",
        user_id=user.id,
        after={"purpose": purpose},
    )
    db.commit()
    return {"purpose": purpose, "valid_hours": passwords.HOURS[purpose]}


@router.patch("/{user_id}", response_model=schemas.UserOut)
def update_user(
    user_id: str,
    body: schemas.UserUpdate,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> models.User:
    item = tenant_item(db, models.User, user_id, user)
    if item.is_service:
        # The identity behind an API key: managed with the key, never as an account.
        error("not_found", "Ressource introuvable", 404)
    changes = {
        key: value
        for key, value in body.model_dump(exclude_unset=True).items()
        if value is not None
    }
    password = changes.pop("password", None)
    if password and item.id == user.id:
        # One's own password changes where the current one is asked for, and the rules
        # for a password of one's own apply.
        error(
            "own_password_elsewhere",
            "Changez votre propre mot de passe depuis Paramètres",
            400,
        )
    previous_role = item.role
    before = {"role": item.role, "is_active": item.is_active, "full_name": item.full_name}
    # An account placed above the caller is out of their reach: no new password, no
    # deactivation, no demotion.
    if role_permissions(db, user.organization_id, item.role) - permissions_of(user):
        error(
            "permission_beyond_own",
            "Ce compte a plus de droits que vous : vous ne pouvez pas le modifier",
            403,
        )
    if changes.get("role") is not None and changes["role"] != item.role:
        _grantable(db, user, changes["role"])
    if item.id == user.id and changes.get("is_active") is False:
        error(
            "self_deactivation_forbidden",
            "Vous ne pouvez pas désactiver votre propre compte",
            400,
        )
    for key, value in changes.items():
        setattr(item, key, value)
    db.flush()
    # Locked, so that two administrators demoting each other at once cannot both pass.
    if not db.scalars(
        select(models.User.id)
        .where(
            models.User.organization_id == user.organization_id,
            models.User.role == "admin",
            models.User.is_active.is_(True),
            models.User.is_service.is_(False),
        )
        .with_for_update()
    ).first():
        # Nobody could administer the organization any more, short of editing the database.
        db.rollback()
        error(
            "last_admin_required",
            "Impossible : il ne resterait aucun administrateur. "
            "Nommez d’abord un autre administrateur.",
            400,
        )
    if password:
        passwords.refuse_guessable(password, item.email, item.full_name)
        # Whoever held a session with the old password loses it; given by somebody else,
        # the new one is provisional.
        passwords.set_password(db, item, password, chosen_by_them=False)
    audit(
        db,
        user.organization_id,
        "user_updated",
        "user",
        item.id,
        "Utilisateur modifié",
        user_id=user.id,
        before=before,
        after={
            "role": item.role,
            "is_active": item.is_active,
            "full_name": item.full_name,
            "password_changed": bool(password),
        },
    )
    if item.role != previous_role:
        audit(
            db,
            user.organization_id,
            "user_role_changed",
            "user",
            item.id,
            "Rôle du compte modifié",
            user_id=user.id,
            before={"role": previous_role},
            after={"role": item.role},
        )
    db.commit()
    return item
