from collections.abc import Callable
from typing import Any, NoReturn, TypeVar, cast

from fastapi import Cookie, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import models
from ..database import get_db
from ..repositories import ResourceRepository
from ..security import decode

ModelT = TypeVar("ModelT")


def error(
    code: str,
    message: str,
    status: int = 400,
    detail: object | None = None,
) -> NoReturn:
    raise HTTPException(
        status_code=status,
        detail={"code": code, "message": message, "detail": detail},
    )


def paginated(items: list[Any], page: int = 1, page_size: int = 25) -> dict[str, Any]:
    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)
    total = len(items)
    start = (page - 1) * page_size
    return {
        "items": items[start : start + page_size],
        "page": page,
        "page_size": page_size,
        "total": total,
    }


def current_user(
    access_token: str | None = Cookie(None),
    db: Session = Depends(get_db),
) -> models.User:
    if not access_token:
        error("unauthorized_action", "Authentification requise", 401)
    try:
        user = db.get(models.User, decode(access_token, "access"))
    except Exception:
        error("unauthorized_action", "Session invalide", 401)
    if not user or not user.is_active:
        error("unauthorized_action", "Compte inactif", 401)
    return user


def allow(*roles: str) -> Callable[..., models.User]:
    def dependency(user: models.User = Depends(current_user)) -> models.User:
        if user.role not in roles:
            error("unauthorized_action", "Permission insuffisante", 403)
        return user

    return dependency


def tenant_item(
    db: Session,
    model: type[ModelT],
    item_id: str,
    user: models.User,
) -> ModelT:
    scoped = ResourceRepository(db).scoped(model, item_id)
    if not scoped.found:
        error("not_found", "Ressource introuvable", 404)
    if scoped.organization_id != user.organization_id:
        error("unauthorized_action", "Ressource hors organisation", 403)
    return cast(ModelT, scoped.item)
