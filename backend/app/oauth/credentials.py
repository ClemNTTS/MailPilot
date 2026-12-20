"""The application an installation registers with Google or Microsoft to read a mailbox.

Each installation needs its own: the secret cannot be shipped in a self-hosted image.
An administrator pastes it in Paramètres; the environment variables remain a fallback."""

from __future__ import annotations

from dataclasses import dataclass

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..database import settings
from ..security import cipher

PROVIDERS = ("gmail", "microsoft")
TENANT = r"^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$"


@dataclass(frozen=True)
class AppCredentials:
    provider: str
    client_id: str = ""
    client_secret: str = ""
    redirect_uri: str = ""
    tenant: str = "common"
    source: str = "none"  # "organization", "environment" or "none"

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)


def redirect_uri(provider: str) -> str:
    """Where the provider sends the user back: the address people open MailPilot at, which
    forwards /api to the backend. It must be declared, to the letter, at the provider."""
    return f"{settings.frontend_origin.rstrip('/')}/api/v1/oauth/{provider}/callback"


def environment_credentials(provider: str) -> AppCredentials:
    if provider == "gmail":
        return AppCredentials(
            provider,
            settings.google_oauth_client_id,
            settings.google_oauth_client_secret,
            settings.google_oauth_redirect_uri,
            source="environment",
        )
    return AppCredentials(
        provider,
        settings.microsoft_oauth_client_id,
        settings.microsoft_oauth_client_secret,
        settings.microsoft_oauth_redirect_uri,
        settings.microsoft_oauth_tenant or "common",
        source="environment",
    )


def stored(db: Session, organization_id: str, provider: str) -> models.OAuthAppCredential | None:
    return db.scalar(
        select(models.OAuthAppCredential).where(
            models.OAuthAppCredential.organization_id == organization_id,
            models.OAuthAppCredential.provider == provider,
        )
    )


def credentials_for(db: Session, organization_id: str, provider: str) -> AppCredentials:
    """What was saved in the application wins; the environment is the fallback."""
    row = stored(db, organization_id, provider)
    if row and row.client_id and row.encrypted_client_secret:
        return AppCredentials(
            provider,
            row.client_id,
            cipher().decrypt(row.encrypted_client_secret.encode()).decode(),
            redirect_uri(provider),
            row.tenant or "common",
            source="organization",
        )
    fallback = environment_credentials(provider)
    return fallback if fallback.configured else AppCredentials(provider, tenant=fallback.tenant)


def configured_providers(db: Session, organization_id: str) -> set[str]:
    return {p for p in PROVIDERS if credentials_for(db, organization_id, p).configured}


def token_endpoint(credentials: AppCredentials) -> str:
    if credentials.provider == "gmail":
        return "https://oauth2.googleapis.com/token"
    return f"https://login.microsoftonline.com/{credentials.tenant}/oauth2/v2.0/token"


SHARED_TENANTS = {"common", "organizations", "consumers"}


def probe(credentials: AppCredentials) -> tuple[bool, str]:
    """Ask the provider whether it knows this application, without signing anyone in.
    Only a real sign-in proves the permissions and the return address.

    Microsoft: the application asks a token for itself; it gets one only if its ID, its
    secret and the directory all match. (Exchanging a made-up code proves nothing there:
    Microsoft rejects the code before it looks at the application.)

    Google has no such request, but it does check the application first: a made-up code
    is refused as "invalid_grant" only once the ID and the secret are accepted."""
    microsoft = credentials.provider == "microsoft"
    name = "Microsoft" if microsoft else "Google"
    if microsoft and credentials.tenant.lower() in SHARED_TENANTS:
        return False, "Indiquez l’ID de l’annuaire (locataire) pour vérifier l’application."
    data = {"client_id": credentials.client_id, "client_secret": credentials.client_secret}
    if microsoft:
        data |= {
            "grant_type": "client_credentials",
            "scope": "https://graph.microsoft.com/.default",
        }
    else:
        data |= {
            "grant_type": "authorization_code",
            "code": "mailpilot-connection-check",
            "redirect_uri": credentials.redirect_uri,
        }
    try:
        response = httpx.post(token_endpoint(credentials), data=data, timeout=15)
        answer = response.json()
    except (httpx.HTTPError, ValueError):
        return False, f"{name} ne répond pas. Vérifiez l’accès à Internet de ce serveur."
    code = str(answer.get("error", ""))
    detail = str(answer.get("error_description", ""))
    accepted = bool(answer.get("access_token")) if microsoft else code == "invalid_grant"
    if accepted:
        return True, (
            f"{name} reconnaît l’application et son secret. Connectez une boîte pour "
            "vérifier les autorisations."
        )
    if "AADSTS90002" in detail or "AADSTS900023" in detail:
        return False, "Microsoft ne connaît pas cet ID de l’annuaire (locataire)."
    if "AADSTS700016" in detail:
        return False, (
            "Microsoft ne trouve pas cette application dans cet annuaire : vérifiez l’ID "
            "d’application et l’ID de l’annuaire."
        )
    if "AADSTS7000215" in detail or "AADSTS7000222" in detail:
        return False, (
            "Microsoft refuse le secret : collez la « Valeur » du secret (pas son ID) et "
            "vérifiez qu’il n’a pas expiré."
        )
    if code == "redirect_uri_mismatch":
        return False, "Google ne connaît pas l’adresse de retour : déclarez-la à l’identique."
    if not microsoft and code in {"invalid_client", "unauthorized_client"}:
        return False, "Google refuse l’identifiant ou le secret de l’application."
    reference = next((word.rstrip(":") for word in detail.split() if word.startswith("AADSTS")), "")
    return False, f"{name} a refusé la vérification ({reference or code or response.status_code})."
