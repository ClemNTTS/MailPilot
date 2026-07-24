from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..database import settings, utcnow
from ..security import cipher
from ..services import audit
from .providers import OAuthProvider, TokenBundle, provider_for


def _encrypt(value: str | None) -> str | None:
    return cipher().encrypt(value.encode()).decode() if value else None


def _decrypt(value: str | None) -> str | None:
    return cipher().decrypt(value.encode()).decode() if value else None


def create_authorization(
    db: Session,
    mailbox: models.Mailbox,
    user: models.User,
    provider_id: str,
) -> tuple[str, str, bool]:
    provider = provider_for(provider_id)
    state = secrets.token_urlsafe(32)
    db.add(
        models.OAuthAuthorizationState(
            organization_id=user.organization_id,
            user_id=user.id,
            mailbox_id=mailbox.id,
            provider=provider_id,
            state_hash=hashlib.sha256(state.encode()).hexdigest(),
            expires_at=utcnow() + timedelta(minutes=10),
        )
    )
    audit(
        db,
        user.organization_id,
        "oauth_consent_started",
        "mailbox",
        mailbox.id,
        f"Consentement OAuth {provider_id} démarré",
        user_id=user.id,
    )
    db.commit()
    return provider.authorization_url(state), state, provider.configured


def consume_state(db: Session, raw_state: str) -> models.OAuthAuthorizationState:
    digest = hashlib.sha256(raw_state.encode()).hexdigest()
    state = db.scalar(
        select(models.OAuthAuthorizationState)
        .where(models.OAuthAuthorizationState.state_hash == digest)
        .with_for_update()
    )
    if not state or state.used_at or state.expires_at <= utcnow():
        raise ValueError("État OAuth invalide, expiré ou déjà utilisé")
    state.used_at = utcnow()
    db.flush()
    return state


def store_connection(
    db: Session,
    state: models.OAuthAuthorizationState,
    bundle: TokenBundle,
    simulated: bool = False,
) -> models.OAuthConnection:
    connection = db.scalar(
        select(models.OAuthConnection).where(
            models.OAuthConnection.mailbox_id == state.mailbox_id
        )
    )
    if not connection:
        connection = models.OAuthConnection(
            organization_id=state.organization_id,
            mailbox_id=state.mailbox_id,
            provider=state.provider,
            encrypted_access_token="",
        )
        db.add(connection)
    connection.provider = state.provider
    connection.encrypted_access_token = _encrypt(bundle.access_token) or ""
    if bundle.refresh_token:
        connection.encrypted_refresh_token = _encrypt(bundle.refresh_token)
    connection.token_expires_at = utcnow() + timedelta(seconds=bundle.expires_in)
    connection.scopes = bundle.scopes
    connection.external_account_id = bundle.external_account_id
    connection.status = "connected"
    connection.revoked_at = None
    connection.is_simulated = simulated
    connection.token_version = (connection.token_version or 0) + 1
    connection.last_rotated_at = utcnow()
    mailbox = db.get(models.Mailbox, state.mailbox_id)
    if mailbox:
        mailbox.auth_mode = "oauth"
        mailbox.status = "connected_simulated" if simulated else "connected"
    audit(
        db,
        state.organization_id,
        "oauth_connected",
        "mailbox",
        state.mailbox_id,
        f"Connexion OAuth {state.provider} établie",
        user_id=state.user_id,
        after={"provider": state.provider, "scopes": bundle.scopes},
    )
    db.commit()
    return connection


def access_token(
    db: Session,
    mailbox_id: str,
    provider_override: OAuthProvider | None = None,
    force_refresh: bool = False,
) -> tuple[str, models.OAuthConnection]:
    connection = db.scalar(
        select(models.OAuthConnection)
        .where(models.OAuthConnection.mailbox_id == mailbox_id)
        .with_for_update()
    )
    if not connection or connection.status != "connected" or connection.revoked_at:
        raise ValueError("Connexion OAuth absente ou révoquée")
    if (
        not force_refresh
        and connection.token_expires_at
        and connection.token_expires_at > utcnow() + timedelta(seconds=60)
    ):
        return _decrypt(connection.encrypted_access_token) or "", connection
    refresh = _decrypt(connection.encrypted_refresh_token)
    if not refresh:
        connection.status = "reconnect_required"
        db.commit()
        raise ValueError("Reconnexion OAuth nécessaire")
    provider = provider_override or provider_for(
        connection.provider, deterministic=connection.is_simulated
    )
    bundle = provider.refresh(refresh)
    connection.encrypted_access_token = _encrypt(bundle.access_token) or ""
    if bundle.refresh_token:
        connection.encrypted_refresh_token = _encrypt(bundle.refresh_token)
    connection.token_expires_at = utcnow() + timedelta(seconds=bundle.expires_in)
    connection.scopes = bundle.scopes
    connection.token_version += 1
    connection.last_rotated_at = utcnow()
    db.commit()
    return bundle.access_token, connection


def revoke(
    db: Session,
    connection: models.OAuthConnection,
    user: models.User,
    provider_override: OAuthProvider | None = None,
) -> None:
    token = _decrypt(connection.encrypted_access_token) or ""
    provider = provider_override or provider_for(
        connection.provider, deterministic=connection.is_simulated
    )
    try:
        provider.revoke(token)
    finally:
        connection.status = "revoked"
        connection.revoked_at = utcnow()
        connection.encrypted_access_token = _encrypt("revoked") or ""
        connection.encrypted_refresh_token = None
        mailbox = db.get(models.Mailbox, connection.mailbox_id)
        if mailbox:
            mailbox.auth_mode = "password"
            mailbox.status = "pending"
        audit(
            db,
            user.organization_id,
            "oauth_revoked",
            "mailbox",
            connection.mailbox_id,
            f"Connexion OAuth {connection.provider} révoquée",
            user_id=user.id,
        )
        db.commit()


def simulation_allowed() -> bool:
    return settings.environment != "production"
