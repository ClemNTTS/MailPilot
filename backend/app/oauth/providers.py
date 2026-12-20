from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import UTC, datetime
from email.message import EmailMessage
from typing import Any, Protocol
from urllib.parse import urlencode

import httpx

from .credentials import AppCredentials, environment_credentials

GOOGLE_SCOPES = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
]
MICROSOFT_SCOPES = ["openid", "email", "offline_access", "Mail.Read", "Mail.Send"]


@dataclass(frozen=True)
class TokenBundle:
    access_token: str
    refresh_token: str | None
    expires_in: int
    scopes: list[str]
    external_account_id: str | None = None


class OAuthProvider(Protocol):
    id: str
    scopes: list[str]

    @property
    def configured(self) -> bool: ...

    def authorization_url(self, state: str) -> str: ...

    def exchange(self, code: str) -> TokenBundle: ...

    def refresh(self, refresh_token: str) -> TokenBundle: ...

    def revoke(self, access_token: str) -> None: ...

    def diagnose(self, access_token: str) -> dict[str, Any]: ...

    def messages(self, access_token: str, cursor: str | None, limit: int) -> list[bytes]: ...

    def send(self, access_token: str, message: EmailMessage) -> str: ...


class GmailProvider:
    id = "gmail"
    scopes = GOOGLE_SCOPES

    def __init__(self, credentials: AppCredentials | None = None) -> None:
        self.credentials = credentials or environment_credentials(self.id)

    @property
    def configured(self) -> bool:
        return self.credentials.configured

    def authorization_url(self, state: str) -> str:
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(
            {
                "client_id": self.credentials.client_id,
                "redirect_uri": self.credentials.redirect_uri,
                "response_type": "code",
                "scope": " ".join(self.scopes),
                "access_type": "offline",
                "prompt": "consent",
                "state": state,
            }
        )

    def _token(self, payload: dict[str, str]) -> TokenBundle:
        response = httpx.post("https://oauth2.googleapis.com/token", data=payload, timeout=20)
        response.raise_for_status()
        data = response.json()
        return TokenBundle(
            access_token=data["access_token"],
            refresh_token=data.get("refresh_token"),
            expires_in=int(data.get("expires_in", 3600)),
            scopes=str(data.get("scope", "")).split() or self.scopes,
        )

    def exchange(self, code: str) -> TokenBundle:
        return self._token(
            {
                "code": code,
                "client_id": self.credentials.client_id,
                "client_secret": self.credentials.client_secret,
                "redirect_uri": self.credentials.redirect_uri,
                "grant_type": "authorization_code",
            }
        )

    def refresh(self, refresh_token: str) -> TokenBundle:
        return self._token(
            {
                "refresh_token": refresh_token,
                "client_id": self.credentials.client_id,
                "client_secret": self.credentials.client_secret,
                "grant_type": "refresh_token",
            }
        )

    def revoke(self, access_token: str) -> None:
        response = httpx.post(
            "https://oauth2.googleapis.com/revoke",
            data={"token": access_token},
            timeout=20,
        )
        response.raise_for_status()

    def diagnose(self, access_token: str) -> dict[str, Any]:
        response = httpx.get(
            "https://gmail.googleapis.com/gmail/v1/users/me/profile",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=20,
        )
        response.raise_for_status()
        data = response.json()
        return {"ok": True, "account": data.get("emailAddress"), "permissions": self.scopes}

    def messages(self, access_token: str, cursor: str | None, limit: int) -> list[bytes]:
        headers = {"Authorization": f"Bearer {access_token}"}
        params: dict[str, Any] = {"maxResults": limit}
        if cursor:
            params["q"] = f"after:{cursor}"
        listing = httpx.get(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages",
            headers=headers,
            params=params,
            timeout=30,
        )
        listing.raise_for_status()
        result: list[bytes] = []
        for item in listing.json().get("messages", []):
            response = httpx.get(
                f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{item['id']}",
                headers=headers,
                params={"format": "raw"},
                timeout=30,
            )
            response.raise_for_status()
            result.append(base64.urlsafe_b64decode(response.json()["raw"] + "==="))
        return result

    def send(self, access_token: str, message: EmailMessage) -> str:
        raw = base64.urlsafe_b64encode(message.as_bytes()).decode().rstrip("=")
        response = httpx.post(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
            headers={"Authorization": f"Bearer {access_token}"},
            json={"raw": raw},
            timeout=30,
        )
        response.raise_for_status()
        return str(response.json()["id"])


class MicrosoftProvider:
    id = "microsoft"
    scopes = MICROSOFT_SCOPES

    def __init__(self, credentials: AppCredentials | None = None) -> None:
        self.credentials = credentials or environment_credentials(self.id)

    @property
    def configured(self) -> bool:
        return self.credentials.configured

    @property
    def _base(self) -> str:
        return f"https://login.microsoftonline.com/{self.credentials.tenant}/oauth2/v2.0"

    def authorization_url(self, state: str) -> str:
        return (
            self._base
            + "/authorize?"
            + urlencode(
                {
                    "client_id": self.credentials.client_id,
                    "redirect_uri": self.credentials.redirect_uri,
                    "response_type": "code",
                    "response_mode": "query",
                    "scope": " ".join(self.scopes),
                    "state": state,
                }
            )
        )

    def _token(self, payload: dict[str, str]) -> TokenBundle:
        response = httpx.post(self._base + "/token", data=payload, timeout=20)
        response.raise_for_status()
        data = response.json()
        return TokenBundle(
            access_token=data["access_token"],
            refresh_token=data.get("refresh_token"),
            expires_in=int(data.get("expires_in", 3600)),
            scopes=str(data.get("scope", "")).split() or self.scopes,
        )

    def exchange(self, code: str) -> TokenBundle:
        return self._token(
            {
                "code": code,
                "client_id": self.credentials.client_id,
                "client_secret": self.credentials.client_secret,
                "redirect_uri": self.credentials.redirect_uri,
                "grant_type": "authorization_code",
                "scope": " ".join(self.scopes),
            }
        )

    def refresh(self, refresh_token: str) -> TokenBundle:
        return self._token(
            {
                "refresh_token": refresh_token,
                "client_id": self.credentials.client_id,
                "client_secret": self.credentials.client_secret,
                "grant_type": "refresh_token",
                "scope": " ".join(self.scopes),
            }
        )

    def revoke(self, access_token: str) -> None:
        # Microsoft does not expose a general token revocation endpoint. Local
        # revocation is immediate; the grant can be removed from Entra by the admin.
        del access_token

    def diagnose(self, access_token: str) -> dict[str, Any]:
        response = httpx.get(
            "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=20,
        )
        response.raise_for_status()
        data = response.json()
        return {
            "ok": True,
            "account": data.get("mail") or data.get("userPrincipalName"),
            "permissions": self.scopes,
        }

    def messages(self, access_token: str, cursor: str | None, limit: int) -> list[bytes]:
        headers = {"Authorization": f"Bearer {access_token}"}
        params: dict[str, Any] = {
            "$top": limit,
            "$orderby": "receivedDateTime asc",
            "$select": "id",
        }
        if cursor:
            # Without a starting point the oldest messages of the inbox come back on
            # every reading, and the recent ones are never reached.
            since = datetime.fromtimestamp(int(cursor), UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            params["$filter"] = f"receivedDateTime ge {since}"
        listing = httpx.get(
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages",
            headers=headers,
            params=params,
            timeout=30,
        )
        listing.raise_for_status()
        result: list[bytes] = []
        for item in listing.json().get("value", []):
            response = httpx.get(
                f"https://graph.microsoft.com/v1.0/me/messages/{item['id']}/$value",
                headers={**headers, "Accept": "message/rfc822"},
                timeout=30,
            )
            response.raise_for_status()
            result.append(response.content)
        return result

    def send(self, access_token: str, message: EmailMessage) -> str:
        response = httpx.post(
            "https://graph.microsoft.com/v1.0/me/sendMail",
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "text/plain",
            },
            content=base64.b64encode(message.as_bytes()),
            timeout=30,
        )
        response.raise_for_status()
        return message.get("Message-ID", "")


class DeterministicProvider:
    def __init__(self, provider_id: str):
        self.id = provider_id
        self.scopes = GOOGLE_SCOPES if provider_id == "gmail" else MICROSOFT_SCOPES
        self.sent: list[bytes] = []

    @property
    def configured(self) -> bool:
        return True

    def authorization_url(self, state: str) -> str:
        return f"http://deterministic.invalid/authorize?state={state}"

    def exchange(self, code: str) -> TokenBundle:
        return TokenBundle(f"access-{code}", f"refresh-{code}", 3600, self.scopes, "demo")

    def refresh(self, refresh_token: str) -> TokenBundle:
        return TokenBundle(
            f"rotated-{refresh_token}",
            f"{refresh_token}-next",
            3600,
            self.scopes,
            "demo",
        )

    def revoke(self, access_token: str) -> None:
        del access_token

    def diagnose(self, access_token: str) -> dict[str, Any]:
        return {
            "ok": bool(access_token),
            "account": "oauth-demo@example.test",
            "permissions": self.scopes,
        }

    def messages(self, access_token: str, cursor: str | None, limit: int) -> list[bytes]:
        del access_token, cursor, limit
        return []

    def send(self, access_token: str, message: EmailMessage) -> str:
        del access_token
        self.sent.append(message.as_bytes())
        return message.get("Message-ID", "deterministic")


def provider_for(
    provider_id: str,
    deterministic: bool = False,
    credentials: AppCredentials | None = None,
) -> OAuthProvider:
    if provider_id not in {"gmail", "microsoft"}:
        raise ValueError("Fournisseur OAuth non pris en charge")
    if deterministic:
        return DeterministicProvider(provider_id)
    return GmailProvider(credentials) if provider_id == "gmail" else MicrosoftProvider(credentials)


def provider_of(db: Any, connection: Any) -> OAuthProvider:
    """The provider of a stored connection, with its organization's own application."""
    from .credentials import credentials_for

    if connection.is_simulated:
        return DeterministicProvider(connection.provider)
    return provider_for(
        connection.provider,
        credentials=credentials_for(db, connection.organization_id, connection.provider),
    )
