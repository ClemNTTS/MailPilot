"""Preparing the Google and Microsoft sign-in from the application."""

import httpx
from cryptography.fernet import Fernet
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.database import Base
from app.mailboxes.providers import detect_provider, list_provider_presets
from app.oauth import credentials, providers
from app.oauth.credentials import AppCredentials, configured_providers, credentials_for, probe
from app.oauth.providers import MicrosoftProvider, provider_for
from app.oauth.setup_router import OAuthAppIn, list_apps, remove_app, save_app
from app.oauth.setup_router import test_app as check_app


@pytest.fixture
def db(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    for name in ("google_oauth_client_id", "google_oauth_client_secret"):
        monkeypatch.setattr(credentials.settings, name, "")
    for name in ("microsoft_oauth_client_id", "microsoft_oauth_client_secret"):
        monkeypatch.setattr(credentials.settings, name, "")
    monkeypatch.setattr(
        credentials.settings, "frontend_origin", "https://mailpilot.cabinet.example"
    )
    monkeypatch.setattr(credentials.settings, "fernet_key", Fernet.generate_key().decode())
    with Session(engine) as session:
        yield session


def admin(db: Session, slug: str = "org") -> models.User:
    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"admin@{slug}.example",
        full_name="Admin",
        password_hash="unused",
        role="admin",
    )
    db.add(user)
    db.commit()
    return user


APP = OAuthAppIn(client_id="app-id", client_secret="s3cret-value", tenant="tenant-id")


def test_nothing_is_ready_until_an_application_is_saved(db) -> None:
    user = admin(db)
    assert configured_providers(db, user.organization_id) == set()
    microsoft, google = list_apps(user, db)
    assert (microsoft["provider"], google["provider"]) == ("microsoft", "gmail")
    assert microsoft["configured"] is False and microsoft["source"] == "none"
    # The address to declare follows the address people open MailPilot at.
    assert microsoft["redirect_uri"] == (
        "https://mailpilot.cabinet.example/api/v1/oauth/microsoft/callback"
    )
    assert [step.get("copy") for step in microsoft["steps"]].count("redirect_uri") == 1


def test_a_saved_application_is_encrypted_and_never_given_back(db) -> None:
    user = admin(db)
    view = save_app("microsoft", APP, user, db)
    assert view["configured"] and view["source"] == "organization" and view["has_secret"]
    assert "s3cret-value" not in str(view)

    row = db.scalar(select(models.OAuthAppCredential))
    assert row is not None and "s3cret-value" not in row.encrypted_client_secret

    current = credentials_for(db, user.organization_id, "microsoft")
    assert (current.client_id, current.client_secret, current.tenant) == (
        "app-id",
        "s3cret-value",
        "tenant-id",
    )
    assert configured_providers(db, user.organization_id) == {"microsoft"}
    events = db.scalars(select(models.AuditEvent.event_type)).all()
    assert "oauth_app_saved" in events
    assert "s3cret-value" not in str(db.scalars(select(models.AuditEvent.new_value)).all())


def test_the_secret_is_kept_when_the_form_leaves_it_blank(db) -> None:
    user = admin(db)
    save_app("microsoft", APP, user, db)
    save_app("microsoft", OAuthAppIn(client_id="new-id", tenant="tenant-id"), user, db)
    current = credentials_for(db, user.organization_id, "microsoft")
    assert (current.client_id, current.client_secret) == ("new-id", "s3cret-value")

    with pytest.raises(HTTPException):  # nothing saved for Google: a secret is required
        save_app("gmail", OAuthAppIn(client_id="google-id"), user, db)


def test_an_application_belongs_to_one_organization(db) -> None:
    first, second = admin(db, "first"), admin(db, "second")
    save_app("gmail", APP, first, db)
    assert configured_providers(db, first.organization_id) == {"gmail"}
    assert configured_providers(db, second.organization_id) == set()
    assert list_apps(second, db)[1]["client_id"] == ""


def test_removing_the_application_falls_back_on_the_environment(db, monkeypatch) -> None:
    user = admin(db)
    save_app("gmail", APP, user, db)
    monkeypatch.setattr(credentials.settings, "google_oauth_client_id", "env-id")
    monkeypatch.setattr(credentials.settings, "google_oauth_client_secret", "env-secret")
    assert credentials_for(db, user.organization_id, "gmail").source == "organization"

    view = remove_app("gmail", user, db)
    assert view["source"] == "environment" and view["configured"]
    # What comes from the server's configuration is not shown in the screen.
    assert view["client_id"] == "" and view["has_secret"] is False


def test_the_mailbox_assistant_offers_the_sign_in_once_it_is_prepared(db, monkeypatch) -> None:
    monkeypatch.setattr(credentials.settings, "environment", "production")
    user = admin(db)

    def outlook() -> dict:
        ready = configured_providers(db, user.organization_id)
        return next(item for item in list_provider_presets(ready) if item["id"] == "microsoft365")

    assert outlook()["oauth_ready"] is False
    save_app("microsoft", APP, user, db)
    assert outlook()["oauth_ready"] is True
    found = detect_provider("onmicrosoft.com", ready=configured_providers(db, user.organization_id))
    assert found["provider"]["oauth_ready"] is True


def test_the_tenant_cannot_carry_a_path() -> None:
    for value in ("../common", "a/b", "a b", "tenant?x=1"):
        with pytest.raises(ValidationError):
            OAuthAppIn(client_id="app-id", client_secret="x", tenant=value)
    assert OAuthAppIn(client_id="app-id", tenant="cabinet.onmicrosoft.com").tenant


def answer(payload: dict, status: int = 400):
    def post(url, data, timeout):
        answer.url, answer.data = url, data
        return httpx.Response(status, json=payload)

    return post


@pytest.mark.parametrize(
    ("payload", "ok", "expected"),
    [
        ({"access_token": "t", "expires_in": 3599}, True, "reconnaît"),
        # Microsoft answers "invalid_grant" before it looks at the application.
        (
            {"error": "invalid_grant", "error_description": "AADSTS9002313: x"},
            False,
            "AADSTS9002313",
        ),
        ({"error": "invalid_client", "error_description": "AADSTS7000215: bad"}, False, "Valeur"),
        ({"error": "unauthorized_client", "error_description": "AADSTS700016"}, False, "trouve"),
        ({"error": "invalid_request", "error_description": "AADSTS90002: x"}, False, "annuaire"),
        ({"error": "invalid_client"}, False, "invalid_client"),
    ],
)
def test_the_check_tells_which_value_is_wrong(monkeypatch, payload, ok, expected) -> None:
    monkeypatch.setattr(credentials.httpx, "post", answer(payload))
    result = probe(AppCredentials("microsoft", "app-id", "secret", "https://x/cb", "tenant-id"))
    assert result[0] is ok and expected in result[1]
    assert answer.url == "https://login.microsoftonline.com/tenant-id/oauth2/v2.0/token"
    assert answer.data["grant_type"] == "client_credentials"


def test_microsoft_cannot_be_checked_without_its_directory(monkeypatch) -> None:
    def refuse(*args, **kwargs):
        raise AssertionError("no request expected")

    monkeypatch.setattr(credentials.httpx, "post", refuse)
    ok, message = probe(AppCredentials("microsoft", "app-id", "secret", "https://x/cb"))
    assert ok is False and "annuaire" in message


def test_google_is_checked_with_a_code_that_cannot_exist(monkeypatch) -> None:
    google = AppCredentials("gmail", "app-id", "secret", "https://x/cb")
    monkeypatch.setattr(credentials.httpx, "post", answer({"error": "invalid_client"}))
    assert probe(google)[0] is False
    monkeypatch.setattr(credentials.httpx, "post", answer({"error": "invalid_grant"}))
    assert probe(google)[0] is True


def test_the_check_runs_on_what_is_typed_before_saving(db, monkeypatch) -> None:
    user = admin(db)
    monkeypatch.setattr(credentials.httpx, "post", answer({"error": "invalid_grant"}))
    assert check_app("gmail", APP, user, db)["ok"] is True
    assert answer.url == "https://oauth2.googleapis.com/token"
    assert answer.data["client_id"] == "app-id"
    assert db.scalar(select(models.OAuthAppCredential)) is None

    def offline(url, data, timeout):
        raise httpx.ConnectError("no route")

    monkeypatch.setattr(credentials.httpx, "post", offline)
    assert check_app("gmail", APP, user, db)["ok"] is False


def test_sign_in_uses_the_organization_application(db) -> None:
    user = admin(db)
    save_app("microsoft", APP, user, db)
    provider = provider_for(
        "microsoft", credentials=credentials_for(db, user.organization_id, "microsoft")
    )
    url = provider.authorization_url("state")
    assert url.startswith("https://login.microsoftonline.com/tenant-id/oauth2/v2.0/authorize?")
    assert "client_id=app-id" in url
    assert "mailpilot.cabinet.example%2Fapi%2Fv1%2Foauth%2Fmicrosoft%2Fcallback" in url
    assert "s3cret-value" not in url


def test_microsoft_reading_starts_at_the_given_moment(monkeypatch) -> None:
    seen: list[dict] = []

    def get(url, headers, params=None, timeout=30):
        seen.append(params or {})
        return httpx.Response(200, json={"value": []}, request=httpx.Request("GET", url))

    monkeypatch.setattr(providers.httpx, "get", get)
    provider = MicrosoftProvider(AppCredentials("microsoft", "id", "secret"))
    provider.messages("token", "1797717120", 20)  # 2026-12-19 21:52:00 UTC
    assert seen[0]["$filter"] == "receivedDateTime ge 2026-12-19T21:52:00Z"
    provider.messages("token", None, 20)
    assert "$filter" not in seen[1]
