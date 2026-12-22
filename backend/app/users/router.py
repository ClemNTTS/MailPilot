from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, error, paginate, tenant_item
from ..database import get_db, utcnow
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
    item = models.User(
        organization_id=user.organization_id,
        email=body.email,
        full_name=body.full_name,
        role=body.role,
        password_hash=hash_password(body.password),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "user_created",
        "user",
        item.id,
        "Utilisateur créé",
        user_id=user.id,
        after={"role": item.role},
    )
    db.commit()
    return item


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
        item.password_hash = hash_password(password)
        # Whoever held a session with the old password loses it.
        db.query(models.AuthSession).filter(
            models.AuthSession.user_id == item.id,
            models.AuthSession.revoked_at.is_(None),
        ).update({"revoked_at": utcnow()}, synchronize_session=False)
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
