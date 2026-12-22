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
    """Counters and waits that end when the test's clock says so."""

    def __init__(self) -> None:
        self.now = 1_000
        self.values: dict[str, tuple[int, int]] = {}

    def live(self, key: str) -> tuple[int, int]:
        count, until = self.values.get(key, (0, 0))
        return (count, until) if until > self.now else (0, 0)

    def increment(self, key: str, window_seconds: int, *, renew: bool = False) -> tuple[int, int]:
        count, until = self.live(key)
        until = self.now + window_seconds if renew or not until else until
        self.values[key] = (count + 1, until)
        return count + 1, window_seconds

    def hold(self, key: str, seconds: int) -> None:
        self.values[key] = (1, self.now + seconds)

    def held(self, key: str) -> int:
        return max(self.live(key)[1] - self.now, 0)

    def forget(self, *keys: str) -> None:
        for key in keys:
            self.values.pop(key, None)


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


def right_password(client, email="alice@acme.fr"):
    return client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})


def later(seconds: int) -> None:
    main.rate_limiter.store.now += seconds


def test_ten_failures_by_someone_else_do_not_keep_the_owner_out(visit) -> None:
    stranger, owner = visit("93.184.216.34"), visit("10.0.0.7")
    statuses = [sign_in(stranger) for _ in range(10)]
    assert statuses[:5] == [401] * 5 and 429 in statuses[5:]
    assert right_password(owner).status_code == 200
    assert sign_in(visit("10.0.0.7"), "bob@acme.fr", PASSWORD) == 200


def test_each_failure_after_the_fourth_doubles_the_wait(visit) -> None:
    client = visit()
    assert [sign_in(client) for _ in range(4)] == [401] * 4
    assert sign_in(client) == 401  # the fifth is looked at, and opens the first wait
    waits = []
    for _ in range(9):
        refused = right_password(client)
        assert refused.status_code == 429
        assert refused.json()["code"] == "login_attempts_exceeded"
        waits.append(refused.json()["detail"]["retry_after"])
        assert int(refused.headers["retry-after"]) == waits[-1]
        later(waits[-1])
        assert sign_in(client) == 401
    assert waits == [5, 10, 20, 40, 80, 160, 320, 600, 600]


def test_an_attempt_refused_for_waiting_is_not_a_failure(visit) -> None:
    client = visit()
    for _ in range(5):
        sign_in(client)
    assert [sign_in(client) for _ in range(6)] == [429] * 6
    later(5)
    assert right_password(client).status_code == 200


def test_the_right_password_wipes_the_slate(visit) -> None:
    client = visit()
    assert [sign_in(client) for _ in range(4)] == [401] * 4
    assert right_password(client).status_code == 200
    # Four more mistakes cost nothing again; right passwords in a row never do.
    assert [sign_in(client) for _ in range(4)] == [401] * 4
    assert [right_password(client).status_code for _ in range(12)] == [200] * 12


def test_failures_are_forgotten_a_quarter_of_an_hour_after_the_last_one(visit) -> None:
    client = visit()
    for _ in range(4):
        sign_in(client)
        later(600)  # spread out, each one still remembers those before
    assert sign_in(client) == 401 and sign_in(client) == 429
    later(901)
    assert [sign_in(client) for _ in range(4)] == [401] * 4


def test_a_search_from_many_addresses_slows_the_whole_account(visit) -> None:
    for index in range(31):
        assert sign_in(visit(f"93.184.216.{index}")) == 401
    refused = right_password(visit("10.0.0.7"))
    assert refused.status_code == 429 and refused.json()["detail"]["retry_after"] == 30
    assert sign_in(visit("10.0.0.7"), "bob@acme.fr", PASSWORD) == 200
    later(30)
    assert right_password(visit("10.0.0.7")).status_code == 200


def test_without_its_store_nobody_waits(visit, monkeypatch) -> None:
    client = visit()
    monkeypatch.setattr(main.rate_limiter, "store", object())
    assert [sign_in(client) for _ in range(8)] == [401] * 8
    assert right_password(client).status_code == 200


def test_an_invented_cookie_does_not_buy_new_attempts(visit) -> None:
    client = visit()
    statuses = [sign_in(client, cookie=f"access_token={uuid.uuid4().hex}") for _ in range(8)]
    assert statuses == [401] * 5 + [429] * 3


def test_an_invented_api_key_does_not_buy_new_attempts(visit) -> None:
    client = visit()
    statuses = [sign_in(client, authorization=f"Bearer mp_{uuid.uuid4().hex}") for _ in range(8)]
    assert statuses == [401] * 5 + [429] * 3


def test_the_wait_follows_the_address_whatever_its_case(visit) -> None:
    client = visit()
    for _ in range(5):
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
