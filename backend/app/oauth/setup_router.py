"""Preparing the Google and Microsoft sign-in from the settings screen.

Whoever administers the installation registers an application at the provider once;
after that, connecting a mailbox is a single "sign in" for everybody else."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require, error
from ..database import get_db, utcnow
from ..security import cipher
from ..services import audit
from .credentials import (
    PROVIDERS,
    TENANT,
    AppCredentials,
    credentials_for,
    probe,
    redirect_uri,
    stored,
)
from .providers import GOOGLE_SCOPES, MICROSOFT_SCOPES
from .responses import OAuthAppOut, OAuthAppTestOut

router = APIRouter(prefix="/api/v1/settings/oauth", tags=["settings"])

GUIDES: dict[str, dict] = {
    "microsoft": {
        "label": "Microsoft 365 et Outlook",
        "console_label": "Ouvrir Microsoft Entra",
        "console_url": (
            "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
        ),
        "who": "À faire une fois par un administrateur Microsoft 365 de l’entreprise.",
        "permissions": ["Mail.Read", "Mail.Send", "offline_access", "openid", "email"],
        "steps": [
            {
                "title": "Créer l’application",
                "text": (
                    "Dans « Inscriptions d’applications », cliquez sur « Nouvelle "
                    "inscription ». Nom : MailPilot. Types de comptes : « Comptes dans cet "
                    "annuaire d’organisation uniquement »."
                ),
            },
            {
                "title": "Déclarer l’adresse de retour",
                "text": (
                    "Sous « URI de redirection », choisissez la plateforme « Web » et "
                    "collez cette adresse, puis cliquez sur « Inscrire »."
                ),
                "copy": "redirect_uri",
            },
            {
                "title": "Relever les deux identifiants",
                "text": (
                    "Sur la page « Vue d’ensemble » de l’application, copiez « ID "
                    "d’application (client) » et « ID de l’annuaire (locataire) » dans les "
                    "champs ci-dessous."
                ),
            },
            {
                "title": "Créer le secret",
                "text": (
                    "Dans « Certificats et secrets », cliquez sur « Nouveau secret client ». "
                    "Copiez tout de suite sa « Valeur » (pas son ID) : elle n’est affichée "
                    "qu’une fois. Notez sa date d’expiration : il faudra en créer un "
                    "nouveau avant."
                ),
            },
            {
                "title": "Autoriser la lecture et l’envoi",
                "text": (
                    "Dans « API autorisées », ajoutez une autorisation « Microsoft Graph » "
                    "de type « Autorisations déléguées » avec les droits ci-dessous, puis "
                    "cliquez sur « Accorder un consentement d’administrateur »."
                ),
                "copy": "permissions",
            },
        ],
        "notice": None,
    },
    "gmail": {
        "label": "Google Workspace et Gmail",
        "console_label": "Ouvrir Google Cloud",
        "console_url": "https://console.cloud.google.com/apis/credentials",
        "who": "À faire une fois par un administrateur Google Workspace de l’entreprise.",
        "permissions": [
            "https://www.googleapis.com/auth/gmail.readonly",
            "https://www.googleapis.com/auth/gmail.send",
        ],
        "steps": [
            {
                "title": "Créer un projet et activer Gmail",
                "text": (
                    "Créez un projet « MailPilot », puis dans « API et services » > "
                    "« Bibliothèque », activez « Gmail API »."
                ),
            },
            {
                "title": "Régler l’écran de consentement",
                "text": (
                    "Dans « Écran de consentement OAuth », choisissez le type « Interne » "
                    "(réservé aux comptes de votre entreprise) et ajoutez les deux "
                    "autorisations ci-dessous."
                ),
                "copy": "permissions",
            },
            {
                "title": "Créer l’identifiant",
                "text": (
                    "Dans « Identifiants », cliquez sur « Créer des identifiants » > « ID "
                    "client OAuth », type « Application Web ». Sous « URI de redirection "
                    "autorisés », collez cette adresse."
                ),
                "copy": "redirect_uri",
            },
            {
                "title": "Relever l’identifiant et le secret",
                "text": (
                    "Copiez « ID client » et « Code secret du client » dans les champs ci-dessous."
                ),
            },
        ],
        "notice": (
            "Sans Google Workspace, seul le type « Externe » est proposé : tant que "
            "l’application reste en mode test chez Google, l’autorisation doit être "
            "renouvelée régulièrement. Pour une adresse @gmail.com, le mot de passe "
            "d’application reste le plus simple."
        ),
    },
}


class OAuthAppIn(BaseModel):
    """An omitted secret means: keep the one already saved."""

    client_id: str = Field(min_length=3, max_length=300)
    client_secret: str | None = Field(default=None, max_length=1000)
    secret_expires_on: date | None = None
    tenant: str | None = Field(default=None, max_length=100, pattern=TENANT)


def _check(provider: str) -> None:
    if provider not in PROVIDERS:
        error("oauth_provider_unsupported", "Fournisseur OAuth non pris en charge", 422)


def _view(db: Session, organization_id: str, provider: str) -> dict:
    current = credentials_for(db, organization_id, provider)
    guide = GUIDES[provider]
    row = stored(db, organization_id, provider)
    expires = row.secret_expires_on if row else None
    return {
        "secret_expires_on": expires.isoformat() if expires else None,
        "secret_days_left": (expires - utcnow().date()).days if expires else None,
        "provider": provider,
        "label": guide["label"],
        "configured": current.configured,
        "source": current.source,
        "client_id": current.client_id if current.source == "organization" else "",
        "has_secret": current.source == "organization",
        "tenant": current.tenant if provider == "microsoft" else None,
        "redirect_uri": current.redirect_uri or redirect_uri(provider),
        "scopes": MICROSOFT_SCOPES if provider == "microsoft" else GOOGLE_SCOPES,
        "console_label": guide["console_label"],
        "console_url": guide["console_url"],
        "who": guide["who"],
        "permissions": guide["permissions"],
        "steps": guide["steps"],
        "notice": guide["notice"],
    }


def _candidate(db: Session, organization_id: str, provider: str, payload: OAuthAppIn):
    """The credentials described by a form: a blank secret falls back on the saved one."""
    row = stored(db, organization_id, provider)
    secret = (payload.client_secret or "").strip()
    if not secret and row:
        secret = cipher().decrypt(row.encrypted_client_secret.encode()).decode()
    if not secret:
        error("oauth_secret_missing", "Collez le secret de l’application.", 422)
    tenant = (payload.tenant or "").strip() or "common"
    return AppCredentials(
        provider, payload.client_id.strip(), secret, redirect_uri(provider), tenant, "organization"
    )


# exclude_unset, on the three routes answering the card: a step without anything to copy
# has no « copy » key, and keeps none.
@router.get("", response_model=list[OAuthAppOut], response_model_exclude_unset=True)
def list_apps(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> list[dict]:
    return [_view(db, user.organization_id, provider) for provider in ("microsoft", "gmail")]


@router.post("/{provider}/test", response_model=OAuthAppTestOut)
def test_app(
    provider: str,
    payload: OAuthAppIn,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    _check(provider)
    ok, message = probe(_candidate(db, user.organization_id, provider, payload))
    return {"ok": ok, "message": message}


@router.put("/{provider}", response_model=OAuthAppOut, response_model_exclude_unset=True)
def save_app(
    provider: str,
    payload: OAuthAppIn,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    _check(provider)
    candidate = _candidate(db, user.organization_id, provider, payload)
    row = stored(db, user.organization_id, provider)
    if not row:
        row = models.OAuthAppCredential(
            organization_id=user.organization_id,
            provider=provider,
            client_id="",
            encrypted_client_secret="",
        )
        db.add(row)
    row.client_id = candidate.client_id
    row.encrypted_client_secret = cipher().encrypt(candidate.client_secret.encode()).decode()
    row.tenant = candidate.tenant if provider == "microsoft" else None
    row.secret_expires_on = payload.secret_expires_on
    db.flush()
    audit(
        db,
        user.organization_id,
        "oauth_app_saved",
        "oauth_app",
        row.id,
        f"Application de connexion {GUIDES[provider]['label']} enregistrée",
        user_id=user.id,
        after={"provider": provider, "client_id": candidate.client_id},
    )
    db.commit()
    return _view(db, user.organization_id, provider)


@router.delete("/{provider}", response_model=OAuthAppOut, response_model_exclude_unset=True)
def remove_app(
    provider: str,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    _check(provider)
    row = stored(db, user.organization_id, provider)
    if row:
        audit(
            db,
            user.organization_id,
            "oauth_app_removed",
            "oauth_app",
            row.id,
            f"Application de connexion {GUIDES[provider]['label']} retirée",
            user_id=user.id,
            before={"provider": provider, "client_id": row.client_id},
        )
        db.delete(row)
        db.commit()
    return _view(db, user.organization_id, provider)
