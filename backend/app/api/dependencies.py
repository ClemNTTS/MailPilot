from collections.abc import Callable
from datetime import UTC
from typing import Any, NoReturn, TypeVar, cast

from fastapi import Cookie, Depends, Header, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models
from ..database import get_db, utcnow
from ..repositories import ResourceRepository
from ..security import claims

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


def escape_like(text: str) -> str:
    """A search typed by a person, safe inside a LIKE pattern (escape character: \\)."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def paginate(
    db: Session, statement: Any, page: int = 1, page_size: int = 25, *, rows: bool = False
) -> dict[str, Any]:
    """One page of a query, counted and cut by the database.

    ``paginated`` above slices a list already in memory: fine for a handful of settings,
    wrong for anything that grows with the mail. ``rows`` keeps whole rows when the
    statement selects several entities.
    """
    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)
    total = db.scalar(select(func.count()).select_from(statement.order_by(None).subquery())) or 0
    window = statement.offset((page - 1) * page_size).limit(page_size)
    items = list(db.execute(window).all()) if rows else list(db.scalars(window).all())
    return {"items": items, "page": page, "page_size": page_size, "total": total}


API_KEY_PREFIX = "mp_"
READ_ONLY_METHODS = {"GET", "HEAD", "OPTIONS"}


def bearer_api_key(authorization: str | None) -> str | None:
    scheme, _, value = (authorization or "").partition(" ")
    value = value.strip()
    return value if scheme.casefold() == "bearer" and value.startswith(API_KEY_PREFIX) else None


def api_key_user(db: Session, secret: str, method: str) -> models.User:
    import hashlib

    item = db.scalar(
        select(models.ApiKey).where(
            models.ApiKey.key_hash == hashlib.sha256(secret.encode()).hexdigest()
        )
    )
    now = utcnow()
    if not item or item.revoked_at or (item.expires_at and item.expires_at <= now):
        error("unauthorized_action", "Clé d’API invalide, expirée ou révoquée", 401)
    user = db.get(models.User, item.service_user_id)
    if not user or not user.is_active:
        error("unauthorized_action", "Clé d’API invalide, expirée ou révoquée", 401)
    if item.scope == "read" and method not in READ_ONLY_METHODS:
        error("unauthorized_action", "Cette clé d’API est en lecture seule", 403)
    if not item.last_used_at or (now - item.last_used_at).total_seconds() > 60:
        item.last_used_at = now
        db.commit()
    return user


# What an account still holding a password chosen by somebody else may reach: who it
# is, and the change of its password. Signing out asks for no account.
BEFORE_OWN_PASSWORD = {"/api/v1/auth/me", "/api/v1/auth/password"}


def current_user(
    request: Request,
    access_token: str | None = Cookie(None),
    authorization: str | None = Header(None),
    db: Session = Depends(get_db),
) -> models.User:
    secret = bearer_api_key(authorization)
    if secret:
        return api_key_user(db, secret, request.method)
    if not access_token:
        error("unauthorized_action", "Authentification requise", 401)
    try:
        session = claims(access_token, "access")
        user = db.get(models.User, str(session["sub"]))
    except Exception:
        error("unauthorized_action", "Session invalide", 401)
    if not user or not user.is_active:
        error("unauthorized_action", "Compte inactif", 401)
    closed = user.sessions_closed_at
    if closed and float(session.get("iat", 0)) < closed.replace(tzinfo=UTC).timestamp():
        # Written before the password changed: closed with the sessions of that time.
        error("unauthorized_action", "Session expirée ou révoquée", 401)
    if user.must_change_password and request.url.path not in BEFORE_OWN_PASSWORD:
        error(
            "password_change_required",
            "Choisissez votre mot de passe avant de continuer",
            403,
        )
    return user


def require(permission: str) -> Callable[..., models.User]:
    """Let in the accounts whose role carries the permission."""
    from ..permissions import PERMISSIONS, can

    if permission not in PERMISSIONS:
        raise ValueError(f"Unknown permission: {permission}")

    def dependency(user: models.User = Depends(current_user)) -> models.User:
        if not can(user, permission):
            error("unauthorized_action", "Permission insuffisante", 403)
        return user

    dependency.permission = permission  # type: ignore[attr-defined]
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
