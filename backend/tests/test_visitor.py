"""The first account is not for whoever reaches a fresh server first from outside."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app import main, models, visitor
from app.database import get_db, settings
from app.rate_limit import FixedWindowRateLimiter

ACCOUNT = {
    "full_name": "Camille Martin",
    "email": "camille@example.org",
    "password": "une phrase assez longue",
}
STRANGER = {"x-mailpilot-peer": "93.184.216.34"}
NEIGHBOUR = {"x-mailpilot-peer": "192.168.1.20"}


class MemoryCounter:
    def __init__(self) -> None:
        self.values: dict[str, int] = {}

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        self.values[key] = self.values.get(key, 0) + 1
        return self.values[key], window_seconds


@pytest.fixture
def packaged(monkeypatch, database_engine):
    """A packaged installation at its first start, reached through its web front."""
    made = sessionmaker(database_engine, expire_on_commit=False)
    monkeypatch.setattr(main, "get_db", lambda: iter([made()]))
    monkeypatch.setattr(
        main, "rate_limiter", FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    )
    monkeypatch.setattr(settings, "initial_admin_password", "")
    monkeypatch.setattr(settings, "setup_token", "")
    monkeypatch.setattr(settings, "trust_forwarded_for", False)
    monkeypatch.setattr(settings, "frontend_reports_peer", True)
    monkeypatch.setattr(settings, "frontend_origin", "http://localhost:3000")

    def override_db():
        with made() as db:
            yield db

    main.app.dependency_overrides[get_db] = override_db
    main.bootstrap()
    client = TestClient(main.app)
    client.people = lambda: made().scalar(select(func.count()).select_from(models.User))
    try:
        yield client
    finally:
        main.app.dependency_overrides.clear()


def test_a_stranger_cannot_take_a_fresh_installation(packaged) -> None:
    assert packaged.get("/api/v1/setup", headers=STRANGER).json() == {
        "needs_setup": True,
        "token_required": False,
        "locked": True,
        # Not the names of a network that is not theirs.
        "open_at": [],
    }
    refused = packaged.post("/api/v1/setup", json=ACCOUNT, headers=STRANGER)
    assert refused.status_code == 403 and refused.json()["code"] == "setup_needs_token"
    assert packaged.people() == 0


@pytest.mark.parametrize(
    "address", ["127.0.0.1", "::1", "192.168.1.20", "172.21.0.1", "::ffff:10.0.0.4", "fe80::1"]
)
def test_the_owners_network_creates_the_account_without_a_code(packaged, address) -> None:
    here = {"x-mailpilot-peer": address}
    assert packaged.get("/api/v1/setup", headers=here).json()["locked"] is False
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=here).status_code == 201


@pytest.mark.parametrize("address", ["", "unknown", "93.184.216.34, 127.0.0.1", "8.8.8.8"])
def test_an_address_that_is_not_plainly_private_is_a_stranger(packaged, address) -> None:
    refused = packaged.post("/api/v1/setup", json=ACCOUNT, headers={"x-mailpilot-peer": address})
    assert refused.status_code == 403


def test_what_the_visitor_says_of_itself_is_not_believed(packaged) -> None:
    lying = {**STRANGER, "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=lying).status_code == 403


def test_a_code_opens_the_screen_to_a_remote_owner(packaged, monkeypatch) -> None:
    monkeypatch.setattr(settings, "setup_token", "let-me-in")
    state = packaged.get("/api/v1/setup", headers=STRANGER).json()
    assert state["locked"] is False and state["token_required"] is True
    created = packaged.post(
        "/api/v1/setup", json={**ACCOUNT, "setup_token": "let-me-in"}, headers=STRANGER
    )
    assert created.status_code == 201


@pytest.mark.parametrize(
    "origin",
    ["https://mailpilot.example.fr", "http://93.184.216.34:3000", "http://[2606:2800:220:1::1946]"],
)
def test_a_public_address_asks_for_a_code_whoever_calls(packaged, monkeypatch, origin) -> None:
    # Behind the HTTPS proxy every visitor reaches the web front from the proxy's address.
    monkeypatch.setattr(settings, "frontend_origin", origin)
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=NEIGHBOUR).status_code == 403


@pytest.mark.parametrize(
    "origin", ["http://192.168.1.5:3000", "http://serveur:3000", "http://mailpilot.lan"]
)
def test_an_address_of_the_local_network_does_not(packaged, monkeypatch, origin) -> None:
    monkeypatch.setattr(settings, "frontend_origin", origin)
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=NEIGHBOUR).status_code == 201


def test_the_screen_is_no_longer_locked_once_an_account_exists(packaged) -> None:
    packaged.post("/api/v1/setup", json=ACCOUNT, headers=NEIGHBOUR)
    assert packaged.get("/api/v1/setup", headers=STRANGER).json() == {
        "needs_setup": False,
        "token_required": False,
        "locked": False,
        "open_at": [],
    }


def test_run_from_the_sources_nothing_reports_an_address_and_nothing_is_refused(
    packaged, monkeypatch
) -> None:
    monkeypatch.setattr(settings, "frontend_reports_peer", False)
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=STRANGER).status_code == 201


def test_sign_in_attempts_are_counted_per_visitor_behind_the_web_front(packaged) -> None:
    packaged.post("/api/v1/setup", json=ACCOUNT, headers=NEIGHBOUR)
    wrong = {"email": "nobody@example.org", "password": "not-the-right-one"}
    limit = main.RATE_LIMITS["/api/v1/auth/login"][0]
    for attempt in range(limit):
        account = {**wrong, "email": f"nobody{attempt}@example.org"}
        assert (
            packaged.post("/api/v1/auth/login", json=account, headers=STRANGER).status_code == 401
        )
    assert packaged.post("/api/v1/auth/login", json=wrong, headers=STRANGER).status_code == 429
    assert packaged.post("/api/v1/auth/login", json=wrong, headers=NEIGHBOUR).status_code == 401


def fake(headers: dict[str, str]):
    return type("Request", (), {"headers": headers, "client": None})()


def test_a_trusted_proxy_names_the_visitor(packaged, monkeypatch) -> None:
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    behind = {"x-forwarded-for": "10.9.9.9, 93.184.216.35", "x-mailpilot-peer": "172.21.0.9"}
    assert visitor.visitor_address(fake(behind)) == "93.184.216.35"


@pytest.mark.parametrize("hop", ["anything-goes-here", "", "10.0.0.1:1234", " "])
def test_a_proxy_that_names_no_address_is_not_quoted(packaged, monkeypatch, hop) -> None:
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    behind = {"x-forwarded-for": hop, "x-mailpilot-peer": "172.21.0.9"}
    assert visitor.visitor_address(fake(behind)) == "172.21.0.9"


def test_a_visitor_from_outside_does_not_get_to_play_the_proxy(packaged, monkeypatch) -> None:
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    lying = {"x-forwarded-for": "127.0.0.1", "x-mailpilot-peer": "93.184.216.34"}
    assert visitor.visitor_address(fake(lying)) == "93.184.216.34"
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=lying).status_code == 403


def test_behind_a_proxy_nobody_trusts_every_visitor_is_a_stranger(packaged, monkeypatch) -> None:
    # The https profile on its default name: the proxy is the peer of every request.
    monkeypatch.setattr(settings, "frontend_origin", "https://localhost")
    proxied = {"x-mailpilot-peer": "172.21.0.9", "x-forwarded-for": "93.184.216.34"}
    assert packaged.get("/api/v1/setup", headers=proxied).json()["locked"] is True
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=proxied).status_code == 403
    for header in ("forwarded", "via", "x-real-ip"):
        proxied = {"x-mailpilot-peer": "172.21.0.9", header: "for=10.0.0.1"}
        assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=proxied).status_code == 403


def test_a_trusted_proxy_lets_the_owner_in_and_keeps_strangers_out(packaged, monkeypatch) -> None:
    monkeypatch.setattr(settings, "frontend_origin", "https://localhost")
    monkeypatch.setattr(settings, "trust_forwarded_for", True)
    stranger = {"x-mailpilot-peer": "172.21.0.9", "x-forwarded-for": "93.184.216.34"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=stranger).status_code == 403
    owner = {"x-mailpilot-peer": "172.21.0.9", "x-forwarded-for": "172.21.0.1"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=owner).status_code == 201


def test_a_page_of_another_site_cannot_create_the_account(packaged) -> None:
    # DNS rebinding: the owner's browser, a private address, a foreign page.
    foreign = {**NEIGHBOUR, "origin": "http://evil.example:3000"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=foreign).status_code == 403
    own = {**NEIGHBOUR, "origin": "http://localhost:3000"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=own).status_code == 201


@pytest.mark.parametrize(
    "address",
    [
        "2002:808:808::1",  # 6to4 of 8.8.8.8
        "2001:0:808:808::1",  # Teredo
        "::ffff:8.8.8.8",
        "0.0.0.0",
        "100.64.0.1",
        "]10.0.0.1[",
        " 10.0.0.1",
        "10.0.0.1:1234",
    ],
)
def test_only_plain_private_addresses_count(address) -> None:
    assert visitor.on_a_private_network(address) is False


@pytest.mark.parametrize(
    "origin",
    [
        "http://1572395042:3000",
        "http://0x5db8d822",
        "http://localhost:3000,https://mailpilot.example.fr",
        "http://localhost.evil.com",
        "http://localhost@evil.com",
        "http://[::ffff:93.184.216.34]",
        "http://[bad",
        "",
    ],
)
def test_an_origin_that_is_not_plainly_local_is_public(monkeypatch, origin) -> None:
    monkeypatch.setattr(settings, "frontend_origin", origin)
    assert visitor.served_locally() is False


@pytest.mark.parametrize(
    "origin", ["http://localhost.:3000", "http://mailpilot.local.", "http://[::1]:3000"]
)
def test_a_local_origin_written_another_way_stays_local(monkeypatch, origin) -> None:
    monkeypatch.setattr(settings, "frontend_origin", origin)
    assert visitor.served_locally() is True


def test_opened_at_another_address_the_refusal_says_so(packaged) -> None:
    # The owner, on the machine itself, at 127.0.0.1 or another port than the declared one.
    here = {**NEIGHBOUR, "origin": "http://127.0.0.1:3310"}
    refused = packaged.post("/api/v1/setup", json=ACCOUNT, headers=here)
    assert refused.status_code == 403 and refused.json()["code"] == "setup_wrong_address"
    assert packaged.people() == 0
    # The screen is told beforehand where the account is created from.
    assert packaged.get("/api/v1/setup", headers=NEIGHBOUR).json()["open_at"] == [
        "http://localhost:3000"
    ]


def test_a_stranger_at_another_address_is_told_nothing_more(packaged) -> None:
    elsewhere = {**STRANGER, "origin": "http://93.184.216.34:3000"}
    refused = packaged.post("/api/v1/setup", json=ACCOUNT, headers=elsewhere)
    assert refused.status_code == 403 and refused.json()["code"] == "setup_needs_token"


def test_every_declared_address_is_named(packaged, monkeypatch) -> None:
    monkeypatch.setattr(
        settings, "frontend_origin", "http://serveur:3000/, http://192.168.1.5:3000"
    )
    assert packaged.get("/api/v1/setup", headers=NEIGHBOUR).json()["open_at"] == [
        "http://192.168.1.5:3000",
        "http://serveur:3000",
    ]


def test_no_address_is_named_when_any_will_do(packaged, monkeypatch) -> None:
    # With a code, the address the screen is opened at is not judged.
    monkeypatch.setattr(settings, "setup_token", "let-me-in")
    assert packaged.get("/api/v1/setup", headers=NEIGHBOUR).json()["open_at"] == []
    monkeypatch.setattr(settings, "setup_token", "")
    # Run from the sources, nothing is refused.
    monkeypatch.setattr(settings, "frontend_reports_peer", False)
    assert packaged.get("/api/v1/setup", headers=NEIGHBOUR).json()["open_at"] == []
    monkeypatch.setattr(settings, "frontend_reports_peer", True)
    # A public address asks for a code whatever the page: naming it would not help.
    monkeypatch.setattr(settings, "frontend_origin", "https://mailpilot.example.fr")
    assert packaged.get("/api/v1/setup", headers=NEIGHBOUR).json()["open_at"] == []


def test_the_rule_itself_is_the_one_of_before(packaged, monkeypatch) -> None:
    # A page whose origin the browser hides is not MailPilot's own.
    hidden = packaged.post("/api/v1/setup", json=ACCOUNT, headers={**NEIGHBOUR, "origin": "null"})
    assert hidden.status_code == 403 and packaged.people() == 0
    # Behind a proxy nobody trusts, the address alone is not what is wrong.
    proxied = {**NEIGHBOUR, "origin": "http://127.0.0.1:3310", "x-forwarded-for": "10.0.0.4"}
    refused = packaged.post("/api/v1/setup", json=ACCOUNT, headers=proxied)
    assert refused.status_code == 403 and refused.json()["code"] == "setup_needs_token"
    # An entry that is no address does not vanish: the installation stays closed.
    monkeypatch.setattr(settings, "frontend_origin", "http://localhost:3000,/")
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=NEIGHBOUR).status_code == 403
    assert packaged.people() == 0


def test_with_a_code_the_address_of_the_page_is_not_judged(packaged, monkeypatch) -> None:
    monkeypatch.setattr(settings, "setup_token", "let-me-in")
    here = {**NEIGHBOUR, "origin": "http://127.0.0.1:3310"}
    wrong = packaged.post("/api/v1/setup", json={**ACCOUNT, "setup_token": "no"}, headers=here)
    assert wrong.status_code == 403 and wrong.json()["code"] == "invalid_setup_token"
    right = {**ACCOUNT, "setup_token": "let-me-in"}
    assert packaged.post("/api/v1/setup", json=right, headers=here).status_code == 201


def test_the_second_declared_address_creates_the_account(packaged, monkeypatch) -> None:
    monkeypatch.setattr(
        settings, "frontend_origin", "http://localhost:3000, http://192.168.1.5:3000/"
    )
    there = {**NEIGHBOUR, "origin": "http://192.168.1.5:3000"}
    assert packaged.post("/api/v1/setup", json=ACCOUNT, headers=there).status_code == 201
