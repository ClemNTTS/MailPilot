from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, error, tenant_item
from ..demo import keep_the_examples_inbox_as_it_is
from ..database import get_db, settings, utcnow
from ..services import audit
from .credentials import credentials_for
from .providers import provider_for, provider_of
from .service import (
    access_token,
    consume_state,
    create_authorization,
    revoke,
    simulation_allowed,
    store_connection,
)

router = APIRouter(prefix="/api/v1/oauth", tags=["oauth"])


def _connection(db: Session, mailbox: models.Mailbox) -> models.OAuthConnection | None:
    return db.scalar(
        select(models.OAuthConnection).where(
            models.OAuthConnection.mailbox_id == mailbox.id,
            models.OAuthConnection.organization_id == mailbox.organization_id,
        )
    )


@router.get("/status/{mailbox_id}", response_model=schemas.OAuthStatus)
def status(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    connection = _connection(db, mailbox)
    return {
        "mailbox_id": mailbox.id,
        "provider": connection.provider if connection else None,
        "status": connection.status if connection else "not_connected",
        "connected": bool(connection and connection.status == "connected"),
        "account": connection.external_account_id if connection else None,
        "scopes": connection.scopes if connection else [],
        "expires_at": connection.token_expires_at if connection else None,
        "token_version": connection.token_version if connection else 0,
        "last_rotated_at": connection.last_rotated_at if connection else None,
        "last_diagnostic_at": connection.last_diagnostic_at if connection else None,
    }


@router.post("/{provider_id}/authorize/{mailbox_id}", response_model=schemas.OAuthAuthorizeOut)
def authorize(
    provider_id: str,
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    keep_the_examples_inbox_as_it_is(mailbox)
    if provider_id not in {"gmail", "microsoft"}:
        error("oauth_provider_unsupported", "Fournisseur OAuth non pris en charge", 422)
    url, _state, configured = create_authorization(db, mailbox, user, provider_id)
    if not configured:
        error(
            "oauth_not_configured",
            "Les identifiants OAuth de ce fournisseur ne sont pas configurés.",
            503,
            {"provider": provider_id},
        )
    return {"authorization_url": url, "provider": provider_id, "expires_in": 600}


@router.get("/{provider_id}/callback", response_class=RedirectResponse)
def callback(
    provider_id: str,
    state: str,
    code: str | None = None,
    oauth_error: str | None = Query(default=None, alias="error"),
    db: Session = Depends(get_db),
):
    try:
        state_row = consume_state(db, state)
        if state_row.provider != provider_id:
            raise ValueError("Le fournisseur ne correspond pas à la demande")
        if oauth_error or not code:
            raise ValueError("Consentement refusé ou code absent")
        provider = provider_for(
            provider_id,
            credentials=credentials_for(db, state_row.organization_id, provider_id),
        )
        if not provider.configured:
            raise ValueError("Fournisseur OAuth non configuré")
        store_connection(db, state_row, provider.exchange(code))
        return RedirectResponse(
            f"{settings.frontend_origin}/mailboxes?oauth=connected&mailbox_id={state_row.mailbox_id}"
        )
    except Exception:
        db.rollback()
        return RedirectResponse(f"{settings.frontend_origin}/mailboxes?oauth=failed")


@router.post("/{provider_id}/simulate/{mailbox_id}", response_model=schemas.OAuthStatus)
def simulate(
    provider_id: str,
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    if not simulation_allowed():
        error("oauth_simulation_disabled", "Simulation OAuth désactivée en production", 403)
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    keep_the_examples_inbox_as_it_is(mailbox)
    if provider_id not in {"gmail", "microsoft"}:
        error("oauth_provider_unsupported", "Fournisseur OAuth non pris en charge", 422)
    _, state, _ = create_authorization(db, mailbox, user, provider_id)
    state_row = consume_state(db, state)
    bundle = provider_for(provider_id, deterministic=True).exchange("local-demo")
    bundle = type(bundle)(
        bundle.access_token,
        bundle.refresh_token,
        bundle.expires_in,
        bundle.scopes,
        mailbox.email_address,
    )
    store_connection(db, state_row, bundle, simulated=True)
    return status(mailbox_id, user, db)


@router.post("/{mailbox_id}/diagnose", response_model=schemas.OAuthDiagnostic)
def diagnose(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    connection = _connection(db, mailbox)
    if not connection:
        error("oauth_not_connected", "Aucune connexion OAuth active", 409)
    try:
        token, connection = access_token(db, mailbox.id)
        result = provider_of(db, connection).diagnose(token)
    except Exception:
        connection.status = "reconnect_required"
        db.commit()
        error(
            "oauth_diagnostic_failed",
            "Les permissions ne peuvent pas être validées. Reconnectez la boîte.",
            409,
        )
    connection.last_diagnostic_at = utcnow()
    audit(
        db,
        user.organization_id,
        "oauth_diagnosed",
        "mailbox",
        mailbox.id,
        "Permissions OAuth vérifiées",
        user_id=user.id,
        after={"provider": connection.provider, "permissions": result["permissions"]},
    )
    db.commit()
    return result


@router.post("/{mailbox_id}/refresh", response_model=schemas.OAuthStatus)
def refresh(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> dict:
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    try:
        access_token(db, mailbox.id, force_refresh=True)
    except ValueError as exc:
        error("oauth_refresh_failed", str(exc), 409)
    return status(mailbox_id, user, db)


@router.delete("/{mailbox_id}", status_code=204)
def disconnect(
    mailbox_id: str,
    user: models.User = Depends(require("mailboxes.manage")),
    db: Session = Depends(get_db),
) -> None:
    mailbox = tenant_item(db, models.Mailbox, mailbox_id, user)
    connection = _connection(db, mailbox)
    if not connection:
        error("oauth_not_connected", "Aucune connexion OAuth active", 404)
    revoke(db, connection, user)
