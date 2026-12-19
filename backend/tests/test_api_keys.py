from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import bearer_api_key
from app.api_keys.router import ApiKeyIn, create_key, hash_key, list_keys, revoke_key
from app.database import Base, get_db, utcnow
from app.main import app
from app.schemas import UserUpdate
from app.users.router import update_user, users


@pytest.fixture
def factory():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)


@pytest.fixture
def client(factory):
    def override_db():
        with factory() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def admin(db: Session, slug: str = "acme") -> models.User:
    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"admin@{slug}.example",
        full_name="Admin",
        password_hash="x",
        role="admin",
    )
    db.add(user)
    db.commit()
    return user


def issue(factory, scope: str = "read", slug: str = "acme", **options) -> tuple[str, str]:
    with factory() as db:
        created = create_key(ApiKeyIn(name="ERP", scope=scope, **options), admin(db, slug), db)
        return created["key"], created["id"]


def auth(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}"}


def test_only_a_mailpilot_bearer_key_is_recognised() -> None:
    assert bearer_api_key("Bearer mp_abc") == "mp_abc"
    assert bearer_api_key("bearer  mp_abc ") == "mp_abc"
    assert bearer_api_key("Bearer eyJhbGciOi") is None
    assert bearer_api_key("Basic mp_abc") is None
    assert bearer_api_key(None) is None


def test_key_is_shown_once_and_only_its_hash_is_stored(factory) -> None:
    key, key_id = issue(factory)
    assert key.startswith("mp_") and len(key) > 40
    with factory() as db:
        stored = db.get(models.ApiKey, key_id)
        assert stored.key_hash == hash_key(key) and key not in str(vars(stored))
        assert stored.prefix == key[:10]
        owner = db.query(models.User).filter_by(is_service=False).one()
        assert "key" not in list_keys(owner, db)["items"][0]
        # The service identity is not a person: hidden from user management.
        assert [item.email for item in users(1, 25, owner, db)["items"]] == [owner.email]


def test_a_read_key_reads_but_cannot_write(client, factory) -> None:
    key, _ = issue(factory, "read")
    assert client.get("/api/v1/cases", headers=auth(key)).status_code == 200
    assert client.get("/api/v1/integrations/export?format=json", headers=auth(key)).json() == {
        "schema_version": "1.0",
        "items": [],
        "total": 0,
    }
    refused = client.post("/api/v1/case-types", headers=auth(key), json={"name": "X"})
    assert refused.status_code == 403 and "lecture seule" in refused.json()["message"]


def test_a_write_key_passes_csrf_but_keeps_its_role(client, factory) -> None:
    key, _ = issue(factory, "write")
    # No CSRF cookie or header: accepted because the key travels in a header.
    saved = client.post(
        "/api/v1/cases/saved-views", headers=auth(key), json={"name": "Vue", "filters": {}}
    )
    assert saved.status_code != 403 or saved.json().get("code") != "csrf_failed"
    # An operator role cannot administer the organization.
    assert client.get("/api/v1/users", headers=auth(key)).status_code == 403
    assert client.get("/api/v1/api-keys", headers=auth(key)).status_code == 403
    assert client.get("/api/v1/settings/ai", headers=auth(key)).status_code == 403


def test_without_a_key_csrf_protection_still_applies(client) -> None:
    response = client.post("/api/v1/case-types", json={"name": "X"})
    assert response.status_code == 403 and response.json()["code"] == "csrf_failed"


def test_unknown_revoked_and_expired_keys_are_rejected(client, factory) -> None:
    assert client.get("/api/v1/cases", headers=auth("mp_unknown")).status_code == 401
    key, key_id = issue(factory)
    with factory() as db:
        owner = db.query(models.User).filter_by(is_service=False).one()
        assert revoke_key(key_id, owner, db)["active"] is False
    assert client.get("/api/v1/cases", headers=auth(key)).status_code == 401
    expiring, expiring_id = issue(factory, slug="globex", expires_in_days=1)
    assert client.get("/api/v1/cases", headers=auth(expiring)).status_code == 200
    with factory() as db:
        db.get(models.ApiKey, expiring_id).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    assert client.get("/api/v1/cases", headers=auth(expiring)).status_code == 401


def test_a_key_only_sees_its_own_organization(client, factory) -> None:
    key, _ = issue(factory, slug="acme")
    with factory() as db:
        other = admin(db, "globex")
        kind = models.CaseType(organization_id=other.organization_id, family_id="f", name="T")
        db.add(kind)
        db.flush()
        case = models.Case(
            organization_id=other.organization_id,
            case_type_id=kind.id,
            external_reference="REF-1",
            title="Dossier",
            sender_email="a@example.com",
        )
        db.add(case)
        db.commit()
        case_id = case.id
    assert client.get("/api/v1/cases", headers=auth(key)).json()["total"] == 0
    assert client.get(f"/api/v1/cases/{case_id}", headers=auth(key)).status_code == 403


def test_a_service_identity_cannot_sign_in(client, factory) -> None:
    issue(factory)
    with factory() as db:
        email = db.query(models.User).filter_by(is_service=True).one().email
    response = client.post("/api/v1/auth/login", json={"email": email, "password": "!" * 12})
    assert response.status_code == 401


def test_key_use_is_recorded(client, factory) -> None:
    key, key_id = issue(factory)
    client.get("/api/v1/cases", headers=auth(key))
    with factory() as db:
        assert db.get(models.ApiKey, key_id).last_used_at is not None


def test_the_last_administrator_cannot_lose_the_role(factory) -> None:
    from fastapi import HTTPException

    with factory() as db:
        boss = admin(db)
        with pytest.raises(HTTPException) as refused:
            update_user(boss.id, UserUpdate(role="reviewer"), boss, db)
        assert refused.value.detail["code"] == "last_admin_required"
        assert db.get(models.User, boss.id).role == "admin"
        # An API key's service account does not count as someone who can administer.
        create_key(ApiKeyIn(name="ERP", scope="write"), boss, db)
        with pytest.raises(HTTPException):
            update_user(boss.id, UserUpdate(role="operator"), boss, db)
        second = models.User(
            organization_id=boss.organization_id,
            email="second@acme.example",
            full_name="Second",
            password_hash="x",
            role="admin",
        )
        db.add(second)
        db.commit()
        assert update_user(boss.id, UserUpdate(role="reviewer"), boss, db).role == "reviewer"
