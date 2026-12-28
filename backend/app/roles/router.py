"""Roles an organization defines beside the four shipped ones."""

import unicodedata
from uuid import uuid4

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import error, require, tenant_item
from ..database import get_db
from ..permissions import PERMISSIONS, SYSTEM_ROLES, permissions_of
from ..services import audit

router = APIRouter(prefix="/api/v1/roles", tags=["roles"])


class RoleIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=300)
    permissions: list[str] = Field(max_length=len(PERMISSIONS))


class RoleOut(BaseModel):
    id: str
    key: str
    name: str
    description: str
    permissions: list[str]
    system: bool
    users: int


class PermissionOut(BaseModel):
    key: str
    group: str
    label: str


class RoleListOut(BaseModel):
    items: list[RoleOut]
    permissions: list[PermissionOut]
    grantable: list[str]


def ordered(permissions: object) -> list[str]:
    """In the order of the catalogue, without what the catalogue no longer knows."""
    granted = set(permissions) if isinstance(permissions, (list, set, frozenset)) else set()
    return [key for key in PERMISSIONS if key in granted]


def _counts(db: Session, organization_id: str) -> dict[str, int]:
    rows = db.execute(
        select(models.User.role, func.count(models.User.id))
        .where(
            models.User.organization_id == organization_id,
            models.User.is_service.is_(False),
        )
        .group_by(models.User.role)
    ).all()
    return {key: count for key, count in rows}


def _custom(db: Session, organization_id: str) -> list[models.Role]:
    return list(
        db.scalars(
            select(models.Role)
            .where(models.Role.organization_id == organization_id)
            .order_by(models.Role.name)
        )
    )


def role_names(db: Session, organization_id: str) -> dict[str, str]:
    """key -> name, for every role an account of the organization can carry."""
    names = {key: name for key, (name, _, _) in SYSTEM_ROLES.items()}
    names.update({item.key: item.name for item in _custom(db, organization_id)})
    return names


def _serialize(item: models.Role, users: int) -> dict:
    return {
        "id": item.id,
        "key": item.key,
        "name": item.name,
        "description": item.description,
        "permissions": ordered(item.permissions),
        "system": False,
        "users": users,
    }


def _plain(name: str) -> str:
    """A name as the eye reads it: invisible characters and edge punctuation do not count."""
    visible = "".join(
        char for char in unicodedata.normalize("NFKC", name) if unicodedata.category(char) != "Cf"
    )
    return " ".join(visible.split()).strip(" .,;:!?-_'’\"").casefold()


def _checked(db: Session, body: RoleIn, user: models.User, current: models.Role | None) -> RoleIn:
    body.name = " ".join(
        "".join(
            char
            for char in unicodedata.normalize("NFKC", body.name)
            if unicodedata.category(char) != "Cf"
        ).split()
    )
    body.description = body.description.strip()
    if len(body.name) < 2:
        error("role_name_required", "Donnez un nom au rôle", 422)
    unknown = sorted(set(body.permissions) - PERMISSIONS.keys())
    if unknown:
        error("unknown_permission", "Permission inconnue", 422, unknown)
    # Nobody hands out a right they do not hold: managing roles must not be a way up.
    beyond = sorted(set(body.permissions) - permissions_of(user))
    if beyond:
        error(
            "permission_beyond_own",
            "Vous ne pouvez pas accorder un droit que vous n’avez pas vous-même",
            403,
            beyond,
        )
    taken = {
        _plain(name)
        for key, name in role_names(db, user.organization_id).items()
        if current is None or key != current.key
    }
    if _plain(body.name) in taken or not _plain(body.name):
        error("role_name_taken", "Un rôle porte déjà ce nom", 409)
    return body


@router.get("", response_model=RoleListOut)
def list_roles(
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    counts = _counts(db, user.organization_id)
    system = [
        {
            "id": key,
            "key": key,
            "name": name,
            "description": description,
            "permissions": ordered(granted),
            "system": True,
            "users": counts.get(key, 0),
        }
        for key, (name, description, granted) in SYSTEM_ROLES.items()
    ]
    custom = [
        _serialize(item, counts.get(item.key, 0)) for item in _custom(db, user.organization_id)
    ]
    return {
        "items": system + custom,
        "permissions": [
            {"key": key, "group": group, "label": label}
            for key, (group, label) in PERMISSIONS.items()
        ],
        # What the caller may tick: never more than their own rights.
        "grantable": ordered(permissions_of(user)),
    }


@router.post("", status_code=201, response_model=RoleOut)
def create_role(
    body: RoleIn,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    body = _checked(db, body, user, None)
    item = models.Role(
        organization_id=user.organization_id,
        key=f"r_{uuid4().hex[:12]}",
        name=body.name,
        description=body.description,
        permissions=ordered(body.permissions),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "role_created",
        "role",
        item.id,
        f"Rôle « {item.name} » créé",
        user_id=user.id,
        after={"name": item.name, "permissions": item.permissions},
    )
    db.commit()
    return _serialize(item, 0)


@router.patch("/{role_id}", response_model=RoleOut)
def update_role(
    role_id: str,
    body: RoleIn,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> dict:
    if role_id in SYSTEM_ROLES:
        error("system_role_locked", "Les rôles fournis ne sont pas modifiables", 403)
    item = tenant_item(db, models.Role, role_id, user)
    # A role holding rights the caller lacks is out of their reach, even to reduce it:
    # otherwise they could take rights away from people placed above them.
    if set(ordered(item.permissions)) - permissions_of(user):
        error(
            "permission_beyond_own",
            "Ce rôle porte des droits que vous n’avez pas : vous ne pouvez pas le modifier",
            403,
        )
    body = _checked(db, body, user, item)
    before = {"name": item.name, "permissions": ordered(item.permissions)}
    item.name = body.name
    item.description = body.description
    item.permissions = ordered(body.permissions)
    after = {"name": item.name, "permissions": item.permissions}
    audit(
        db,
        user.organization_id,
        "role_updated",
        "role",
        item.id,
        f"Rôle « {item.name} » modifié",
        user_id=user.id,
        before=before,
        after=after,
    )
    db.commit()
    return _serialize(item, _counts(db, user.organization_id).get(item.key, 0))


@router.delete("/{role_id}", status_code=204)
def delete_role(
    role_id: str,
    user: models.User = Depends(require("users.manage")),
    db: Session = Depends(get_db),
) -> None:
    if role_id in SYSTEM_ROLES:
        error("system_role_locked", "Les rôles fournis ne sont pas supprimables", 403)
    item = tenant_item(db, models.Role, role_id, user)
    if set(ordered(item.permissions)) - permissions_of(user):
        error(
            "permission_beyond_own",
            "Ce rôle porte des droits que vous n’avez pas : vous ne pouvez pas le supprimer",
            403,
        )
    holders = db.scalar(
        select(func.count(models.User.id)).where(
            models.User.organization_id == user.organization_id,
            models.User.role == item.key,
        )
    )
    if holders:
        error(
            "role_in_use",
            f"{holders} compte(s) portent encore ce rôle : donnez-leur un autre rôle d’abord",
            409,
            {"users": holders},
        )
    audit(
        db,
        user.organization_id,
        "role_deleted",
        "role",
        item.id,
        f"Rôle « {item.name} » supprimé",
        user_id=user.id,
        before={"name": item.name, "permissions": ordered(item.permissions)},
    )
    db.delete(item)
    db.commit()
