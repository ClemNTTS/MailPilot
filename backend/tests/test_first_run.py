"""First run on screen: one administrator, created once, then the guided start."""

from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import ai_config, first_boot, main, models, workers
from app.database import Base, get_db, settings, utcnow
from app.demo import DEMO_MAILBOX
from app.rate_limit import FixedWindowRateLimiter
from app.security import hash_password
from app.setup import router as setup

PASSWORD = "A-long-enough-passphrase-1"
ACCOUNT = {
    "organization_name": "Cabinet Martin",
    "full_name": "Virginie Martin",
    "email": "Virginie@Martin.example",
    "password": PASSWORD,
}


class MemoryCounter:
    def __init__(self) -> None:
        self.values: dict[str, int] = {}

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        self.values[key] = self.values.get(key, 0) + 1
        return self.values[key], window_seconds


@pytest.fixture
def factory(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    made = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "get_db", lambda: iter([made()]))
    monkeypatch.setattr(
        main, "rate_limiter", FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    )
    return made


@pytest.fixture
def client(factory):
    def override_db():
        with factory() as db:
            yield db

    main.app.dependency_overrides[get_db] = override_db
    try:
        yield TestClient(main.app)
    finally:
        main.app.dependency_overrides.clear()


@pytest.fixture
def fresh(client, monkeypatch):
    """A packaged installation at its first start: no password was configured."""
    monkeypatch.setattr(settings, "initial_admin_password", "")
    main.bootstrap()
    return client


def csrf(client: TestClient) -> dict[str, str]:
    return {"x-csrf-token": client.cookies.get("csrf_token")}


def test_a_fresh_installation_has_no_account_and_says_so(fresh, factory) -> None:
    assert fresh.get("/api/v1/setup").json() == {
        "needs_setup": True,
        "token_required": False,
        "locked": False,
    }
    with factory() as db:
        assert db.scalar(select(models.User)) is None
        assert db.scalar(select(models.CaseType)).name == "Onboarding fournisseur"


def test_a_configured_password_still_creates_the_account_at_start(client, factory) -> None:
    main.bootstrap()
    assert client.get("/api/v1/setup").json()["needs_setup"] is False
    assert client.post("/api/v1/setup", json=ACCOUNT).status_code == 409
    with factory() as db:
        assert db.scalar(select(models.User)).email == settings.initial_admin_email


def test_starting_twice_does_not_create_a_second_organisation(fresh, factory) -> None:
    main.bootstrap()
    with factory() as db:
        assert len(db.scalars(select(models.Organization)).all()) == 1


def test_the_first_visitor_becomes_administrator_and_is_signed_in(fresh, factory) -> None:
    created = fresh.post("/api/v1/setup", json=ACCOUNT)
    assert created.status_code == 201
    assert created.json()["role"] == "admin"
    assert created.json()["email"] == "virginie@martin.example"
    assert fresh.get("/api/v1/auth/me").json()["full_name"] == "Virginie Martin"
    assert fresh.get("/api/v1/setup").json()["needs_setup"] is False
    with factory() as db:
        assert db.scalar(select(models.Organization)).name == "Cabinet Martin"
        events = db.scalars(select(models.AuditEvent.event_type)).all()
        assert "first_account_created" in events


def test_the_account_then_signs_in_with_its_password(fresh) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    fresh.cookies.clear()
    signed = fresh.post(
        "/api/v1/auth/login", json={"email": "virginie@martin.example", "password": PASSWORD}
    )
    assert signed.status_code == 200


def test_setup_is_refused_for_good_once_an_account_exists(fresh, factory) -> None:
    assert fresh.post("/api/v1/setup", json=ACCOUNT).status_code == 201
    fresh.cookies.clear()
    second = fresh.post("/api/v1/setup", json={**ACCOUNT, "email": "intrus@example.org"})
    assert second.status_code == 409
    assert second.json()["code"] == "setup_already_done"
    with factory() as db:
        assert len(db.scalars(select(models.User)).all()) == 1


def test_a_service_account_does_not_count_as_installed(fresh, factory) -> None:
    with factory() as db:
        organization = db.scalar(select(models.Organization))
        db.add(
            models.User(
                organization_id=organization.id,
                email="key@service.invalid",
                full_name="Clé",
                role="viewer",
                is_service=True,
                password_hash=hash_password(PASSWORD),
            )
        )
        db.commit()
    assert fresh.get("/api/v1/setup").json()["needs_setup"] is True


@pytest.mark.parametrize(
    "change",
    [{"password": "too-short"}, {"email": "not-an-address"}, {"full_name": ""}],
)
def test_setup_refuses_a_weak_or_incomplete_account(fresh, change) -> None:
    assert fresh.post("/api/v1/setup", json={**ACCOUNT, **change}).status_code == 422
    assert fresh.get("/api/v1/setup").json()["needs_setup"] is True


def test_a_setup_token_keeps_strangers_out(fresh, monkeypatch) -> None:
    monkeypatch.setattr(settings, "setup_token", "let-me-in")
    assert fresh.get("/api/v1/setup").json()["token_required"] is True
    assert fresh.post("/api/v1/setup", json=ACCOUNT).status_code == 403
    wrong = fresh.post("/api/v1/setup", json={**ACCOUNT, "setup_token": "guess"})
    assert wrong.json()["code"] == "invalid_setup_token"
    assert (
        fresh.post("/api/v1/setup", json={**ACCOUNT, "setup_token": " let-me-in "}).status_code
        == 201
    )


def test_setup_attempts_are_limited(fresh, monkeypatch) -> None:
    monkeypatch.setattr(settings, "setup_token", "let-me-in")
    statuses = [
        fresh.post("/api/v1/setup", json={**ACCOUNT, "setup_token": f"guess-{index}"}).status_code
        for index in range(11)
    ]
    assert statuses == [403] * 10 + [429]
    # Reading the state is what every visit to the sign-in page does: never limited.
    assert {fresh.get("/api/v1/setup").status_code for _ in range(15)} == {200}


def test_the_checklist_follows_the_installation(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(setup, "engine_ready", lambda db, organization_id: False)
    assert fresh.get("/api/v1/setup/checklist").json() == {
        "ai_engine": False,
        "mailbox": False,
        "cases": 0,
        "demo": {"state": "idle", "detail": None},
    }


def test_the_examples_load_without_an_ai_engine(fresh, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(setup, "engine_ready", lambda db, organization_id: False)
    queued: list[str] = []
    monkeypatch.setattr(workers.load_demonstration, "delay", queued.append)

    assert fresh.post("/api/v1/demo/load", headers=csrf(fresh)).status_code == 202
    assert len(queued) == 1


def a_case_from(db, mailbox_name: str | None) -> models.Case:
    organization = db.scalar(select(models.Organization))
    mailbox = None
    if mailbox_name:
        mailbox = models.Mailbox(
            organization_id=organization.id,
            name=mailbox_name,
            email_address="boite@example.org",
            host="mail.example.org",
            username="boite",
            encrypted_password="",
        )
        db.add(mailbox)
        db.flush()
    return models.Case(organization_id=organization.id, mailbox_id=mailbox and mailbox.id)


def test_fixed_rules_read_the_examples_and_nothing_else(fresh, factory, monkeypatch) -> None:
    """Without an engine, only what arrives in the examples' own inbox is read by rules."""
    fresh.post("/api/v1/setup", json=ACCOUNT)
    nothing = ai_config.AIConfig("none", "none")
    monkeypatch.setattr(ai_config, "for_organization", lambda db, organization_id: nothing)
    with factory() as db:
        assert ai_config.for_case(db, a_case_from(db, DEMO_MAILBOX)).kind == "deterministic"
        assert ai_config.for_case(db, a_case_from(db, "Comptabilité")) is nothing
        assert ai_config.for_case(db, a_case_from(db, None)) is nothing


def test_a_chosen_engine_reads_the_examples_too(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    chosen = ai_config.AIConfig("ollama", ai_config.OLLAMA_KIND, "http://ollama:11434", "a-model")
    monkeypatch.setattr(ai_config, "for_organization", lambda db, organization_id: chosen)
    with factory() as db:
        assert ai_config.for_case(db, a_case_from(db, DEMO_MAILBOX)) is chosen


def test_loading_the_examples_is_queued_once(fresh, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(setup, "engine_ready", lambda db, organization_id: True)
    queued: list[str] = []
    monkeypatch.setattr(workers.load_demonstration, "delay", queued.append)

    assert fresh.post("/api/v1/demo/load", headers=csrf(fresh)).status_code == 202
    assert len(queued) == 1
    assert fresh.get("/api/v1/setup/checklist").json()["demo"]["state"] == "running"
    again = fresh.post("/api/v1/demo/load", headers=csrf(fresh))
    assert again.json()["code"] == "demo_load_running"
    assert len(queued) == 1


def test_a_load_that_went_silent_can_be_started_again(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(setup, "engine_ready", lambda db, organization_id: True)
    monkeypatch.setattr(workers.load_demonstration, "delay", lambda user_id: None)
    fresh.post("/api/v1/demo/load", headers=csrf(fresh))
    with factory() as db:
        event = db.scalar(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "demo_load_requested")
        )
        event.created_at = utcnow() - timedelta(hours=2)
        db.commit()
    assert fresh.get("/api/v1/setup/checklist").json()["demo"]["state"] == "failed"
    assert fresh.post("/api/v1/demo/load", headers=csrf(fresh)).status_code == 202


def test_only_an_administrator_loads_the_examples(fresh, factory) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    with factory() as db:
        user = db.scalar(select(models.User))
        user.role = "operator"
        db.commit()
    assert fresh.post("/api/v1/demo/load", headers=csrf(fresh)).status_code == 403
    assert fresh.get("/api/v1/setup/checklist").status_code == 403


def run_worker(monkeypatch, factory, outcome) -> str:
    """Run the background load with a stand-in loader; return the recorded event."""
    seen: dict = {}

    def fake_load(args, session=None, with_accounts=True):
        seen.update(api=args.api, email=args.email, session=session, accounts=with_accounts)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    from app import database
    from app.demo import loader

    monkeypatch.setattr(loader, "load", fake_load)
    monkeypatch.setattr(database, "SessionLocal", factory)
    with factory() as db:
        user_id = db.scalar(select(models.User.id))
    workers.load_demonstration(user_id)
    assert seen["session"]["access_token"] and seen["session"]["csrf_token"]
    assert seen["accounts"] is False and seen["api"] == settings.internal_api_url
    with factory() as db:
        # Only the load's own events: the account's was written in the same instant.
        return db.scalars(
            select(models.AuditEvent.event_type)
            .where(models.AuditEvent.event_type.like("demo_%"))
            .order_by(models.AuditEvent.created_at.desc())
        ).first()


def test_the_background_load_records_its_outcome(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    assert run_worker(monkeypatch, factory, 0) == "demo_loaded"
    assert fresh.get("/api/v1/setup/checklist").json()["demo"]["state"] == "done"


def test_the_background_load_reports_a_failure_in_words(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    failure = RuntimeError("Import de 01.eml : erreur 500")
    assert run_worker(monkeypatch, factory, failure) == "demo_load_failed"
    demo = fresh.get("/api/v1/setup/checklist").json()["demo"]
    assert demo["state"] == "failed" and "Import de 01.eml" in demo["detail"]


def test_a_new_installation_generates_no_administrator_password(tmp_path: Path) -> None:
    created = first_boot.generate(tmp_path)
    assert "admin_password" not in created
    resolved = first_boot.resolve({}, tmp_path)
    assert resolved["INITIAL_ADMIN_PASSWORD"] == ""
    assert "à l’écran" in first_boot.credentials({}, tmp_path)


def test_an_older_installation_keeps_its_generated_password(tmp_path: Path) -> None:
    first_boot.generate(tmp_path)
    (tmp_path / "admin_password").write_text("inherited-secret\n", encoding="utf-8")
    assert first_boot.resolve({}, tmp_path)["INITIAL_ADMIN_PASSWORD"] == "inherited-secret"
    assert "inherited-secret" in first_boot.credentials({}, tmp_path)
    configured = first_boot.resolve({"INITIAL_ADMIN_PASSWORD": "from-the-vault"}, tmp_path)
    assert configured["INITIAL_ADMIN_PASSWORD"] == "from-the-vault"


def test_a_lost_password_is_replaced_from_the_server(fresh, factory, monkeypatch, capsys) -> None:
    from app import reset_password

    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(reset_password, "SessionLocal", factory)
    assert reset_password.main(["nobody@martin.example"]) == 1
    assert reset_password.main([]) == 2
    assert reset_password.main(["Virginie@Martin.example"]) == 0
    replacement = capsys.readouterr().out.split(" : ")[1].split()[0]

    # The session opened at setup is closed, the old password is dead, the new one works.
    assert fresh.post("/api/v1/auth/refresh").status_code == 401
    fresh.cookies.clear()
    login = {"email": "virginie@martin.example"}
    assert fresh.post("/api/v1/auth/login", json={**login, "password": PASSWORD}).status_code == 401
    assert (
        fresh.post("/api/v1/auth/login", json={**login, "password": replacement}).status_code == 200
    )
