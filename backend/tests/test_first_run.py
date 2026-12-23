"""First run on screen: one administrator, created once, then the guided start."""

from datetime import timedelta
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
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
        "examples_available": True,
    }


def test_the_examples_load_without_an_ai_engine(fresh, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    monkeypatch.setattr(setup, "engine_ready", lambda db, organization_id: False)
    queued: list[str] = []
    monkeypatch.setattr(workers.load_demonstration, "delay", queued.append)

    assert fresh.post("/api/v1/demo/load", headers=csrf(fresh)).status_code == 202
    assert len(queued) == 1


def a_case_from(db, mailbox_name: str | None, example: bool = False) -> models.Case:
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
            is_example=example,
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
        marked = a_case_from(db, "Peu importe son nom", example=True)
        assert ai_config.for_case(db, marked).kind == "deterministic"
        assert ai_config.for_case(db, a_case_from(db, "Comptabilité")) is nothing
        assert ai_config.for_case(db, a_case_from(db, None)) is nothing
        # A real mailbox that carries the examples' name is not the examples' inbox.
        assert ai_config.for_case(db, a_case_from(db, DEMO_MAILBOX)) is nothing


def test_a_chosen_engine_reads_the_examples_too(fresh, factory, monkeypatch) -> None:
    fresh.post("/api/v1/setup", json=ACCOUNT)
    chosen = ai_config.AIConfig("ollama", ai_config.OLLAMA_KIND, "http://ollama:11434", "a-model")
    monkeypatch.setattr(ai_config, "for_organization", lambda db, organization_id: chosen)
    with factory() as db:
        assert ai_config.for_case(db, a_case_from(db, DEMO_MAILBOX, example=True)) is chosen


REAL_MAILBOX = {
    "email_address": "compta@martin.example",
    "host": "imap.martin.example",
    "username": "compta",
    "password": "un-mot-de-passe-de-boite",
}


@pytest.fixture
def installed(fresh, monkeypatch):
    """An installation with its account, able to keep a mailbox password."""
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    fresh.post("/api/v1/setup", json=ACCOUNT)
    return fresh


def a_case_type(factory) -> str:
    with factory() as db:
        organization = db.scalar(select(models.Organization))
        case_type = models.CaseType(organization_id=organization.id, name="Onboarding fournisseur")
        db.add(case_type)
        db.commit()
        return case_type.id


@pytest.mark.parametrize(
    "name",
    [DEMO_MAILBOX, "démonstration  mailpit", " DEMONSTRATION MAILPIT ", "Demonstration Mailpit"],
)
def test_nobody_gives_a_mailbox_the_name_of_the_examples(installed, name) -> None:

    refused = installed.post(
        "/api/v1/mailboxes", headers=csrf(installed), json={**REAL_MAILBOX, "name": name}
    )

    assert refused.status_code == 422
    assert refused.json()["code"] == "mailbox_name_reserved"


def test_a_mailbox_is_not_renamed_into_the_examples(installed) -> None:
    real = installed.post(
        "/api/v1/mailboxes", headers=csrf(installed), json={**REAL_MAILBOX, "name": "Comptabilité"}
    ).json()
    assert real["is_example"] is False

    renamed = installed.patch(
        f"/api/v1/mailboxes/{real['id']}", headers=csrf(installed), json={"name": DEMO_MAILBOX}
    )

    assert renamed.status_code == 422
    assert renamed.json()["code"] == "mailbox_name_reserved"


def test_the_application_makes_the_inbox_of_the_examples_once(installed, factory) -> None:
    body = {"case_type_id": a_case_type(factory)}

    first = installed.post("/api/v1/demo/mailbox", headers=csrf(installed), json=body)
    again = installed.post("/api/v1/demo/mailbox", headers=csrf(installed), json=body)

    assert first.status_code == 200
    made = first.json()
    assert (made["name"], made["is_example"], made["sync_enabled"]) == (DEMO_MAILBOX, True, False)
    assert (made["host"], made["smtp_host"]) == ("imap.invalid", "mailpit")
    assert again.json()["id"] == made["id"]
    # The inbox of the examples is not a mailbox the installation was given.
    assert installed.get("/api/v1/setup/checklist").json()["mailbox"] is False
    assert installed.get("/api/v1/setup/checklist").json()["demo"]["state"] == "done"


def test_the_inbox_of_the_examples_is_not_pointed_at_a_real_server(installed, factory) -> None:
    made = installed.post(
        "/api/v1/demo/mailbox", headers=csrf(installed), json={"case_type_id": a_case_type(factory)}
    ).json()

    changed = installed.patch(
        f"/api/v1/mailboxes/{made['id']}",
        headers=csrf(installed),
        json={"host": "imap.martin.example", "sync_enabled": True},
    )

    assert changed.status_code == 409
    assert changed.json()["code"] == "mailbox_example_read_only"
    with factory() as db:
        assert db.get(models.Mailbox, made["id"]).host == "imap.invalid"


def the_examples_inbox(installed, factory) -> dict:
    return installed.post(
        "/api/v1/demo/mailbox",
        headers=csrf(installed),
        json={"case_type_id": a_case_type(factory)},
    ).json()


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/oauth/gmail/authorize/{id}",
        "/api/v1/oauth/gmail/simulate/{id}",
        "/api/v1/mailboxes/{id}/sync",
    ],
)
def test_the_inbox_of_the_examples_is_never_connected_nor_collected(
    installed, factory, path
) -> None:
    """Connected to a real account, it would take real mail in and answer it."""
    made = the_examples_inbox(installed, factory)
    with factory() as db:
        db.get(models.Mailbox, made["id"]).status = "connected"
        db.commit()

    refused = installed.post(path.format(id=made["id"]), headers=csrf(installed))

    assert refused.status_code == 409
    assert refused.json()["code"] == "mailbox_example_read_only"
    with factory() as db:
        assert db.get(models.Mailbox, made["id"]).auth_mode == "password"


def test_the_collection_skips_the_inbox_of_the_examples(installed, factory, monkeypatch) -> None:
    from app import mail

    made = the_examples_inbox(installed, factory)
    with factory() as db:
        db.get(models.Mailbox, made["id"]).status = "connected"
        db.commit()
    monkeypatch.setattr(mail, "SessionLocal", factory)

    assert mail.sync_mailbox(made["id"]) == 0
    with factory() as db:
        untouched = db.get(models.Mailbox, made["id"])
        assert (untouched.last_sync_at, untouched.last_sync_error) == (None, None)


def test_only_who_loads_the_examples_puts_a_message_in_their_inbox(installed, factory) -> None:
    made = the_examples_inbox(installed, factory)
    message = {"mailbox_id": made["id"]}
    eml = {"file": ("vrai.eml", b"From: a@b.example\nSubject: Vrai\n\nBonjour", "message/rfc822")}
    with factory() as db:
        db.scalar(select(models.User)).role = "operator"
        db.commit()

    imported = installed.post(
        "/api/v1/emails/import", headers=csrf(installed), data=message, files=eml
    )

    assert imported.status_code == 403


def test_only_an_administrator_makes_the_inbox_of_the_examples(installed, factory) -> None:
    case_type_id = a_case_type(factory)
    with factory() as db:
        user = db.scalar(select(models.User))
        user.role = "operator"
        db.commit()

    refused = installed.post(
        "/api/v1/demo/mailbox", headers=csrf(installed), json={"case_type_id": case_type_id}
    )

    assert refused.status_code == 403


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


def test_without_the_mail_catcher_the_examples_are_not_offered(installed, factory, monkeypatch):
    """Started with MAIL_CATCHER=0: the replies of the examples would have nowhere to go."""
    from app import demo

    monkeypatch.setattr(demo, "mail_catcher_reachable", lambda: False)
    monkeypatch.setattr(workers.load_demonstration, "delay", lambda user_id: pytest.fail("queued"))

    assert installed.get("/api/v1/setup/checklist").json()["examples_available"] is False
    for path, body in (
        ("/api/v1/demo/load", None),
        ("/api/v1/demo/mailbox", {"case_type_id": a_case_type(factory)}),
    ):
        refused = installed.post(path, headers=csrf(installed), json=body)
        assert refused.status_code == 409, path
        assert refused.json()["code"] == "demo_mail_catcher_absent"
    # Nothing was started: the examples are not shown as loading or failed.
    assert installed.get("/api/v1/setup/checklist").json()["demo"]["state"] == "idle"
    with factory() as db:
        assert db.scalar(select(models.Mailbox)) is None


def test_the_mail_catcher_is_looked_for_where_the_examples_send() -> None:
    import socket

    from app import demo

    assert (demo.EXAMPLE_MAILBOX["smtp_host"], demo.EXAMPLE_MAILBOX["smtp_port"]) == (
        "mailpit",
        1025,
    )
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        listening.listen(1)
        port = listening.getsockname()[1]
        assert demo.answers("127.0.0.1", port) is True
    # The same port, now closed; and a name that does not exist, as without the service.
    assert demo.answers("127.0.0.1", port) is False
    assert demo.answers("mailpit.invalid", 1025) is False


def test_a_message_handed_over_as_json_opens_a_case(installed, factory, monkeypatch) -> None:
    """``POST /emails/ingest`` answered 500 to every message: the mailbox was given twice."""
    from app.emails import router as emails

    monkeypatch.setattr(emails.run_pipeline, "delay", lambda *args: None)
    mailbox = installed.post(
        "/api/v1/mailboxes",
        headers=csrf(installed),
        json={**REAL_MAILBOX, "name": "Comptabilité", "case_type_id": a_case_type(factory)},
    ).json()

    received = installed.post(
        "/api/v1/emails/ingest",
        headers=csrf(installed),
        json={
            "mailbox_id": mailbox["id"],
            "provider_message_id": "<1@fournisseur.example>",
            "sender": "contact@fournisseur.example",
            "subject": "Demande de référencement",
            "body_text": "Bonjour",
        },
    )

    assert received.status_code in {200, 201}, received.text
    with factory() as db:
        message = db.scalar(select(models.EmailMessage))
        assert (message.mailbox_id, message.subject) == (mailbox["id"], "Demande de référencement")
        assert db.get(models.Case, message.case_id).mailbox_id == mailbox["id"]
