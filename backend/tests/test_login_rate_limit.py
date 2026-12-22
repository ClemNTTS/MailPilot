"""Who a sign-in attempt counts against: an address and an account, never a cookie."""

import uuid
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main, models
from app.database import Base, get_db, settings
from app.rate_limit import FixedWindowRateLimiter
from app.security import hash_password

PASSWORD = "A-long-enough-passphrase-1"


class MemoryCounter:
    def __init__(self) -> None:
        self.values: dict[str, int] = {}

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        self.values[key] = self.values.get(key, 0) + 1
        return self.values[key], window_seconds


@pytest.fixture
def visit(monkeypatch):
    """Returns a function that opens a client as seen from a given address."""
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        organization = models.Organization(name="acme", slug="acme")
        db.add(organization)
        db.flush()
        for name in ("alice", "bob"):
            db.add(
                models.User(
                    organization_id=organization.id,
                    email=f"{name}@acme.fr",
                    full_name=name,
                    role="admin",
                    password_hash=hash_password(PASSWORD),
                )
            )
        db.commit()

    def override_db():
        with factory() as db:
            yield db

    monkeypatch.setattr(
        main, "rate_limiter", FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    )
    main.app.dependency_overrides[get_db] = override_db
    try:
        yield lambda address="10.0.0.7": TestClient(main.app, client=(address, 50000))
    finally:
        main.app.dependency_overrides.clear()


def sign_in(client, email="alice@acme.fr", password="not-the-password", **headers) -> int:
    body = {"email": email, "password": password}
    return client.post("/api/v1/auth/login", json=body, headers=headers).status_code


def test_ten_failures_on_one_account_leave_the_others_alone(visit) -> None:
    # Behind the web front every visitor reaches the API from the same address.
    client = visit()
    assert [sign_in(client) for _ in range(10)] == [401] * 10
    refused = client.post(
        "/api/v1/auth/login", json={"email": "alice@acme.fr", "password": PASSWORD}
    )
    # The account is closed for a while, even to the right password.
    assert refused.status_code == 429
    assert refused.json()["code"] == "login_attempts_exceeded"
    assert int(refused.headers["retry-after"]) > 60
    assert sign_in(client, "bob@acme.fr", PASSWORD) == 200


def test_an_invented_cookie_does_not_buy_new_attempts(visit) -> None:
    client = visit()
    statuses = [sign_in(client, cookie=f"access_token={uuid.uuid4().hex}") for _ in range(12)]
    assert statuses[:10] == [401] * 10
    assert statuses[10:] == [429, 429]


def test_an_invented_api_key_does_not_buy_new_attempts(visit) -> None:
    client = visit()
    statuses = [sign_in(client, authorization=f"Bearer mp_{uuid.uuid4().hex}") for _ in range(12)]
    assert statuses[10:] == [429, 429]


def test_the_account_limit_follows_the_address_whatever_its_case(visit) -> None:
    client = visit()
    for _ in range(10):
        sign_in(client, "Alice@ACME.fr")
    assert sign_in(client, "alice@acme.fr") == 429


def test_one_address_cannot_try_every_account(visit) -> None:
    client = visit()
    statuses = [sign_in(client, f"user{index}@acme.fr") for index in range(31)]
    assert statuses[:30] == [401] * 30
    assert statuses[30] == 429


def test_the_forwarded_address_counts_only_when_the_proxy_is_trusted(visit, monkeypatch) -> None:
    client = visit()
    spoofed = [
        sign_in(client, f"user{index}@acme.fr", **{"x-forwarded-for": f"203.0.113.{index}"})
        for index in range(31)
    ]
    assert spoofed[30] == 429  # the header is ignored: still one address

    monkeypatch.setattr(
        main, "rate_limiter", FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    )
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    trusted = [
        sign_in(
            client,
            f"user{index}@acme.fr",
            **{"x-forwarded-for": f"198.51.100.9, 203.0.113.{index % 2}"},
        )
        for index in range(40)
    ]
    assert 429 not in trusted  # two callers, twenty attempts each


def test_a_signed_in_user_is_counted_as_themselves(visit) -> None:
    client = visit()
    assert sign_in(client, password=PASSWORD) == 200
    scope = main.rate_limit_policy("/api/v1/auth/preferences", "PATCH")[0]
    genuine = client.cookies.get("access_token")

    def carrier(cookie: str) -> SimpleNamespace:
        return SimpleNamespace(headers={}, cookies={"access_token": cookie}, client=None)

    assert main.caller_identity(carrier(genuine), scope).startswith("user:")
    assert main.caller_identity(carrier("invented"), scope) == "unknown"
