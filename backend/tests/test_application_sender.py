"""The address the application itself writes from: an SMTP account of its own, apart from
the mailboxes it reads. Its password is stored encrypted and no answer ever carries it."""

import json
from collections.abc import Iterator

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from app import fingerprint, models, sender
from app.api.dependencies import current_user
from app.database import get_db, settings
from app.main import app
from app.security import cipher

SECRET = "smtp-secret-9f3b1c7e"
ACCOUNT = {
    "host": "smtp.cabinet.example",
    "port": 587,
    "security": "starttls",
    "username": "mailpilot@cabinet.example",
    "password": SECRET,
    "from_address": "mailpilot@cabinet.example",
    "from_name": "MailPilot du cabinet",
}


@pytest.fixture
def api(database_engine: Engine, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    # No name is looked up from a test: the names of the examples lead nowhere.
    monkeypatch.setattr(sender, "resolve", lambda host: [])
    factory = sessionmaker(database_engine, expire_on_commit=False)
    with factory() as db:
        for slug, role in (("acme", "admin"), ("other", "admin")):
            organization = models.Organization(name=slug, slug=f"sender-{slug}")
            db.add(organization)
            db.flush()
            db.add(
                models.User(
                    organization_id=organization.id,
                    email=f"admin@{slug}.example",
                    full_name="Admin",
                    password_hash="x",
                    role=role,
                )
            )
        db.commit()
    signed_in = {"email": "admin@acme.example"}

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def override_user() -> models.User:
        with factory() as db:
            return db.scalars(
                select(models.User).where(models.User.email == signed_in["email"])
            ).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    client = TestClient(app, cookies={"csrf_token": "t"}, headers={"x-csrf-token": "t"})
    client.factory = factory  # type: ignore[attr-defined]
    client.signed_in = signed_in  # type: ignore[attr-defined]
    try:
        yield client
    finally:
        app.dependency_overrides.clear()


def test_nothing_is_configured_at_first_and_what_depends_on_it_stays_quiet(
    api: TestClient,
) -> None:
    assert api.get("/api/v1/settings/sender").json() == {
        "configured": False,
        "host": "",
        "port": 587,
        "security": "auto",
        "username": "",
        "has_password": False,
        "verified": False,
        "from_address": "",
        "from_name": "",
    }
    with api.factory() as db:  # type: ignore[attr-defined]
        organization = db.scalar(select(models.Organization))
        assert sender.is_configured(db, organization.id) is False
        assert sender.sender_of(db, organization.id) is None


def test_the_password_is_stored_encrypted_and_no_answer_carries_it(
    api: TestClient,
) -> None:
    saved = api.put("/api/v1/settings/sender", json=ACCOUNT)
    assert saved.status_code == 200, saved.text
    expected = {**ACCOUNT, "configured": True, "has_password": True, "verified": False}
    del expected["password"]
    assert saved.json() == expected
    answers = [
        saved,
        api.get("/api/v1/settings/sender"),
        api.get("/api/v1/settings"),
        api.get("/api/v1/audit?page_size=100"),
    ]
    for answer in answers:
        assert answer.status_code == 200, (answer.request.url, answer.text)
        assert SECRET not in answer.text, answer.request.url
    with api.factory() as db:  # type: ignore[attr-defined]
        stored = db.scalars(
            select(models.OrganizationSettings.sender_password_encrypted).where(
                models.OrganizationSettings.sender_password_encrypted.is_not(None)
            )
        ).one()
        assert SECRET not in stored
        assert cipher().decrypt(stored.encode()).decode() == SECRET
        # The backup check that every secret still opens counts this one too.
        assert fingerprint.secrets(db) == {"opened": 1, "unreadable": 0}
        events = db.scalars(select(models.AuditEvent)).all()
        assert {event.event_type for event in events} == {"sender_updated"}
        assert SECRET not in json.dumps(
            [[event.previous_value, event.new_value, event.message] for event in events]
        )


def test_no_answer_of_the_contract_has_a_place_for_the_password() -> None:
    schemas = app.openapi()["components"]["schemas"]
    assert "password" in schemas["SenderIn"]["properties"]
    assert set(schemas["SenderOut"]["properties"]) == {
        "configured",
        "verified",
        "host",
        "port",
        "security",
        "username",
        "has_password",
        "from_address",
        "from_name",
    }


@pytest.mark.parametrize(
    "moved", [{"host": "smtp.ailleurs.example"}, {"username": "autre@cabinet.example"}]
)
def test_the_stored_password_never_follows_the_account_to_another_server_or_identity(
    api: TestClient, moved: dict
) -> None:
    """Otherwise pointing the account at a server of one's own, then trying it, would
    hand over the password without ever having known it."""
    api.put("/api/v1/settings/sender", json=ACCOUNT)

    kept = api.put("/api/v1/settings/sender", json={**ACCOUNT, "password": None, "port": 465})
    assert kept.json()["has_password"] is True
    answer = api.put("/api/v1/settings/sender", json={**ACCOUNT, "password": None, **moved})

    assert answer.json()["has_password"] is False
    with api.factory() as db:  # type: ignore[attr-defined]
        organization = db.scalar(select(models.Organization).order_by(models.Organization.slug))
        assert sender.sender_of(db, organization.id).password == ""  # type: ignore[union-attr]


def test_without_authentication_no_password_is_kept(api: TestClient) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    plain = api.put("/api/v1/settings/sender", json={**ACCOUNT, "security": "plain"})
    assert plain.json()["has_password"] is False


@pytest.mark.parametrize("host", ["postgres", "Redis", "backend", "169.254.169.254"])
def test_the_installation_itself_and_the_metadata_range_are_not_sending_servers(
    api: TestClient, monkeypatch: pytest.MonkeyPatch, host: str
) -> None:
    monkeypatch.setattr(sender, "resolve", lambda name: [name] if name[0].isdigit() else [])
    refused = api.put("/api/v1/settings/sender", json={**ACCOUNT, "host": host})
    assert refused.status_code == 422
    assert refused.json()["code"] == "sender_host_refused"
    assert api.get("/api/v1/settings/sender").json()["configured"] is False


def test_saving_again_without_a_password_keeps_it_and_removing_forgets_everything(
    api: TestClient,
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    renamed = api.put(
        "/api/v1/settings/sender", json={**ACCOUNT, "password": None, "from_name": "Cabinet"}
    )
    assert renamed.json()["has_password"] is True and renamed.json()["from_name"] == "Cabinet"
    with api.factory() as db:  # type: ignore[attr-defined]
        organization = db.scalar(select(models.Organization).order_by(models.Organization.slug))
        assert sender.sender_of(db, organization.id).password == SECRET  # type: ignore[union-attr]

    assert api.delete("/api/v1/settings/sender").status_code == 200
    assert api.get("/api/v1/settings/sender").json()["configured"] is False
    with api.factory() as db:  # type: ignore[attr-defined]
        assert fingerprint.secrets(db) == {"opened": 0, "unreadable": 0}


def test_the_account_belongs_to_one_organization_and_to_its_administrators(
    api: TestClient,
) -> None:
    api.put("/api/v1/settings/sender", json=ACCOUNT)
    api.signed_in["email"] = "admin@other.example"  # type: ignore[attr-defined]
    assert api.get("/api/v1/settings/sender").json()["configured"] is False
    with api.factory() as db:  # type: ignore[attr-defined]
        user = db.scalars(
            select(models.User).where(models.User.email == "admin@other.example")
        ).one()
        user.role = "operator"
        db.commit()
    for call in (
        lambda: api.get("/api/v1/settings/sender"),
        lambda: api.put("/api/v1/settings/sender", json=ACCOUNT),
        lambda: api.delete("/api/v1/settings/sender"),
    ):
        assert call().status_code == 403


@pytest.mark.parametrize(
    "wrong",
    [
        {"host": ""},
        {"host": "smtp.cabinet.example/path"},
        {"port": 0},
        {"from_address": "pas-une-adresse"},
        {"from_name": "Cabinet\r\nBcc: tous@ailleurs.example"},
        {"security": "none"},
        # A field left out: the refusal must not send the rest of the form back.
        {"from_address": None},
        {"from_address": "a@b.fr\nBcc: autre@ailleurs.fr"},
        {"from_address": "MailPilot <a@b.fr>"},
        {"from_address": "a@b.fr, c@d.fr"},
        {"from_address": "a b@c.fr"},
        {"port": None},
    ],
)
def test_an_account_that_cannot_work_is_refused(api: TestClient, wrong: dict) -> None:
    refused = api.put("/api/v1/settings/sender", json={**ACCOUNT, **wrong})
    assert refused.status_code == 422 and refused.json()["code"] == "validation_error"
    assert SECRET not in refused.text


def test_a_value_refused_by_a_rule_of_ours_is_a_422_not_a_500(api: TestClient) -> None:
    """Before, the answer carried the exception itself and could not be written."""
    refused = api.post(
        "/api/v1/case-types",
        json={
            "name": "Fournisseur",
            "description": "Référencement d'un fournisseur",
            "decision_rules": {"minimum_completeness": 150},
        },
    )
    assert refused.status_code == 422, refused.text
    assert "minimum_completeness" in refused.text


def test_an_in_house_address_is_accepted(api: TestClient) -> None:
    """An internal server writes from a ".local" domain: the setting must not refuse it."""
    saved = api.put(
        "/api/v1/settings/sender", json=ACCOUNT | {"from_address": "mailpilot@intranet.local"}
    )
    assert saved.status_code == 200
    assert saved.json()["from_address"] == "mailpilot@intranet.local"
