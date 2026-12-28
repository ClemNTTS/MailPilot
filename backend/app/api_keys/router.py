"""API keys: how another system reads or drives cases without a browser session.

A key is shown once and only its SHA-256 is stored. Each key acts as its own service
identity, so the audit trail names the key rather than the person who created it.
"""

import hashlib
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import error, require, tenant_item
from ..permissions import API_READ, permissions_of, role_permissions
from ..database import get_db, utcnow
from ..services import audit

router = APIRouter(prefix="/api/v1/api-keys", tags=["api-keys"])

KEY_PREFIX = "mp_"
# What a key may do, expressed with the application's own roles.
SCOPES = {"read": API_READ, "write": "operator"}


class ApiKeyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    scope: str = Field(pattern="^(read|write)$")
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)


class ApiKeyOut(BaseModel):
    id: str
    name: str
    prefix: str
    scope: str
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None
    revoked_at: datetime | None
    active: bool


class ApiKeyListOut(BaseModel):
    items: list[ApiKeyOut]


class ApiKeyCreatedOut(ApiKeyOut):
    """The only answer that carries the secret: it is shown once."""

    key: str


def hash_key(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def serialize(item: models.ApiKey) -> dict:
    return {
        "id": item.id,
        "name": item.name,
        "prefix": item.prefix,
        "scope": item.scope,
        "created_at": item.created_at,
        "expires_at": item.expires_at,
        "last_used_at": item.last_used_at,
        "revoked_at": item.revoked_at,
        "active": is_active(item, utcnow()),
    }


def is_active(item: models.ApiKey, now: datetime) -> bool:
    return item.revoked_at is None and (item.expires_at is None or item.expires_at > now)


def human_admin(user: models.User = Depends(require("api_keys.manage"))) -> models.User:
    # A key must not be able to mint or revoke keys.
    if user.is_service:
        error("unauthorized_action", "Action réservée à un administrateur connecté", 403)
    return user


@router.get("", response_model=ApiKeyListOut)
def list_keys(user: models.User = Depends(human_admin), db: Session = Depends(get_db)) -> dict:
    items = db.scalars(
        select(models.ApiKey)
        .where(models.ApiKey.organization_id == user.organization_id)
        .order_by(models.ApiKey.created_at.desc())
    ).all()
    return {"items": [serialize(item) for item in items]}


@router.post("", status_code=201, response_model=ApiKeyCreatedOut)
def create_key(
    body: ApiKeyIn, user: models.User = Depends(human_admin), db: Session = Depends(get_db)
) -> dict:
    # A key acts with a role: minting one must not be a way to rights its maker lacks.
    beyond = role_permissions(db, user.organization_id, SCOPES[body.scope]) - permissions_of(user)
    if beyond:
        error(
            "permission_beyond_own",
            "Cette clé aurait plus de droits que vous : choisissez la lecture seule, "
            "ou demandez à un administrateur",
            403,
        )
    secret = KEY_PREFIX + secrets.token_urlsafe(32)
    service_user = models.User(
        organization_id=user.organization_id,
        email=f"cle-{secrets.token_hex(8)}@api.mailpilot.fr",
        full_name=f"Clé d’API · {body.name}",
        password_hash="!",  # not a valid hash: this identity can never sign in
        role=SCOPES[body.scope],
        is_service=True,
    )
    db.add(service_user)
    db.flush()
    item = models.ApiKey(
        organization_id=user.organization_id,
        service_user_id=service_user.id,
        created_by_id=user.id,
        name=body.name,
        prefix=secret[:10],
        key_hash=hash_key(secret),
        scope=body.scope,
        expires_at=utcnow() + timedelta(days=body.expires_in_days)
        if body.expires_in_days
        else None,
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "api_key_created",
        "api_key",
        item.id,
        f"Clé d’API « {body.name} » créée",
        user_id=user.id,
        after={"scope": body.scope, "expires_at": str(item.expires_at or "")},
    )
    db.commit()
    return {**serialize(item), "key": secret}


@router.delete("/{key_id}", response_model=ApiKeyOut)
def revoke_key(
    key_id: str, user: models.User = Depends(human_admin), db: Session = Depends(get_db)
) -> dict:
    item = tenant_item(db, models.ApiKey, key_id, user)
    if item.revoked_at is None:
        item.revoked_at = utcnow()
        service_user = db.get(models.User, item.service_user_id)
        if service_user:
            service_user.is_active = False
        audit(
            db,
            user.organization_id,
            "api_key_revoked",
            "api_key",
            item.id,
            f"Clé d’API « {item.name} » révoquée",
            user_id=user.id,
        )
        db.commit()
    return serialize(item)
