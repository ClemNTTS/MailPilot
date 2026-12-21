from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import allow, error, paginated, tenant_item
from ..database import get_db
from ..security import hash_password
from ..services import audit

router = APIRouter(prefix="/api/v1/users", tags=["users"])


@router.get("", response_model=schemas.UserPage)
def users(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> dict:
    items = db.scalars(
        select(models.User)
        .where(
            models.User.organization_id == user.organization_id,
            models.User.is_service.is_(False),
        )
        .order_by(models.User.full_name)
    ).all()
    return paginated(list(items), page, page_size)


@router.get("/assignable", response_model=schemas.AssignableUsers)
def assignable_users(
    purpose: Literal["decisions", "problems"] | None = Query(None, alias="for"),
    user: models.User = Depends(allow("admin", "reviewer", "operator")),
    db: Session = Depends(get_db),
) -> dict:
    """Who work can be given to. Names and roles only: the directory stays with admins.

    A decision only goes to someone who may take it: `?for=decisions` leaves operators out.
    """
    roles = ["admin", "reviewer"] if purpose == "decisions" else ["admin", "reviewer", "operator"]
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
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.User:
    existing = db.scalar(
        select(models.User).where(
            models.User.organization_id == user.organization_id,
            models.User.email == body.email,
        )
    )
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
    )
    db.commit()
    return item


@router.patch("/{user_id}", response_model=schemas.UserOut)
def update_user(
    user_id: str,
    body: schemas.UserUpdate,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.User:
    item = tenant_item(db, models.User, user_id, user)
    changes = body.model_dump(exclude_unset=True)
    password = changes.pop("password", None)
    if item.id == user.id and changes.get("is_active") is False:
        error(
            "self_deactivation_forbidden",
            "Vous ne pouvez pas désactiver votre propre compte",
            400,
        )
    for key, value in changes.items():
        setattr(item, key, value)
    db.flush()
    if not db.scalar(
        select(models.User.id).where(
            models.User.organization_id == user.organization_id,
            models.User.role == "admin",
            models.User.is_active.is_(True),
            models.User.is_service.is_(False),
        )
    ):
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
    audit(
        db,
        user.organization_id,
        "user_updated",
        "user",
        item.id,
        "Utilisateur modifié",
        user_id=user.id,
    )
    db.commit()
    return item
