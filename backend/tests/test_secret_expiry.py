"""The warning raised before a sign-in application's secret expires."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import mail, models
from app.api.dependencies import current_user
from app.database import Base, get_db
from app.exceptions import service
from app.exceptions.router import TYPE_LABELS
from app.exceptions.service import SECRET_RENEWED, SECRET_WARNING_DAYS, refresh_organization
from app.main import app
from app.oauth import credentials, setup_router

NOW = datetime(2026, 12, 20, 10, 30, 0)
TODAY = NOW.date()
CSRF = {"x-csrf-token": "token"}
URL = "/api/v1/settings/oauth"


class Clock:
    """The moment the code under test believes it is."""

    def __init__(self) -> None:
        self.now = NOW

    def __call__(self) -> datetime:
        return self.now

    def advance(self, days: int) -> None:
        self.now += timedelta(days=days)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    frozen = Clock()
    monkeypatch.setattr(service, "utcnow", frozen)
    monkeypatch.setattr(setup_router, "utcnow", frozen)
    return frozen


@pytest.fixture
def db(clock: Clock) -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def organization(db: Session, slug: str = "acme") -> str:
    item = models.Organization(name=slug, slug=slug)
    db.add(item)
    db.flush()
    return item.id


def holder(db: Session, organization_id: str) -> str:
    """Someone of the organization, to hold an incident."""
    user = models.User(
        organization_id=organization_id,
        email="someone@example.com",
        full_name="Someone",
        password_hash="x",
        role="operator",
    )
    db.add(user)
    db.flush()
    return user.id


def sign_in_app(
    db: Session,
    organization_id: str,
    *,
    days: int | None,
    provider: str = "microsoft",
) -> models.OAuthAppCredential:
    """A stored application whose secret ends `days` after the frozen today."""
    row = models.OAuthAppCredential(
        organization_id=organization_id,
        provider=provider,
        client_id="app-id",
        encrypted_client_secret="encrypted",
        tenant="tenant-id" if provider == "microsoft" else None,
        secret_expires_on=None if days is None else TODAY + timedelta(days=days),
    )
    db.add(row)
    db.flush()
    return row


def incidents(db: Session, organization_id: str) -> list[models.OperationalException]:
    return list(
        db.scalars(
            select(models.OperationalException)
            .where(models.OperationalException.organization_id == organization_id)
            .order_by(models.OperationalException.source_key)
        )
    )


# --- When the warning is raised ----------------------------------------------------------


def test_the_warning_starts_a_month_ahead() -> None:
    assert SECRET_WARNING_DAYS == 30
    assert "credential_expiring" in TYPE_LABELS


@pytest.mark.parametrize("days", [31, 45, 400])
def test_a_secret_ending_in_more_than_thirty_days_raises_nothing(db: Session, days: int) -> None:
    org = organization(db)
    sign_in_app(db, org, days=days)

    assert refresh_organization(db, org) == 0
    assert incidents(db, org) == []


def test_an_application_without_an_end_date_raises_nothing(db: Session) -> None:
    org = organization(db)
    sign_in_app(db, org, days=None)
    sign_in_app(db, org, days=None, provider="gmail")

    assert refresh_organization(db, org) == 0
    assert incidents(db, org) == []


def test_an_organization_without_application_raises_nothing(db: Session) -> None:
    org = organization(db)

    assert refresh_organization(db, org) == 0
    assert incidents(db, org) == []


@pytest.mark.parametrize(
    ("days", "priority", "risk", "when"),
    [
        (30, "high", "medium", "expire dans 30 jours, le 19/01/2027"),
        (8, "high", "medium", "expire dans 8 jours, le 28/12/2026"),
        (7, "urgent", "high", "expire dans 7 jours, le 27/12/2026"),
        (1, "urgent", "high", "expire dans 1 jour, le 21/12/2026"),
        (0, "urgent", "high", "expire aujourd’hui"),
        (-1, "urgent", "high", "a expiré le 19/12/2026 : les boîtes Microsoft ne se relèvent plus"),
        (
            -90,
            "urgent",
            "high",
            "a expiré le 21/09/2026 : les boîtes Microsoft ne se relèvent plus",
        ),
    ],
)
def test_the_incident_gets_more_pressing_as_the_end_date_approaches(
    db: Session, days: int, priority: str, risk: str, when: str
) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=days)
    expires = TODAY + timedelta(days=days)

    assert refresh_organization(db, org) == 1

    (incident,) = incidents(db, org)
    assert incident.exception_type == "credential_expiring"
    assert incident.source_key == f"oauth-secret:{row.id}:{expires.isoformat()}"
    assert incident.status == "open"
    assert (incident.priority, incident.risk_level) == (priority, risk)
    assert incident.cause == f"Le secret de l’application de connexion Microsoft {when}."
    assert incident.evidence == {
        "provider": "microsoft",
        "expires_on": expires.isoformat(),
        "days_left": days,
    }
    assert incident.pipeline_step == "mailbox_sync"
    assert incident.case_id is None
    assert incident.recommended_actions == service.RECOMMENDATIONS["credential_expiring"]
    assert len(incident.recommended_actions) == 2


def test_a_google_application_is_named_google(db: Session) -> None:
    org = organization(db)
    sign_in_app(db, org, days=-3, provider="gmail")

    refresh_organization(db, org)

    (incident,) = incidents(db, org)
    assert incident.cause == (
        "Le secret de l’application de connexion Google a expiré le 17/12/2026 : "
        "les boîtes Google ne se relèvent plus."
    )
    assert incident.evidence["provider"] == "gmail"


def test_each_application_of_an_organization_gets_its_own_incident(db: Session) -> None:
    org = organization(db)
    microsoft = sign_in_app(db, org, days=20)
    google = sign_in_app(db, org, days=5, provider="gmail")
    sign_in_app(db, organization(db, "far"), days=200)

    assert refresh_organization(db, org) == 2

    by_key = {item.source_key: item.priority for item in incidents(db, org)}
    assert by_key == {
        f"oauth-secret:{microsoft.id}:2027-01-09": "high",
        f"oauth-secret:{google.id}:2026-12-25": "urgent",
    }


# --- Over time ---------------------------------------------------------------------------


def test_refreshing_again_keeps_a_single_incident(db: Session) -> None:
    org = organization(db)
    sign_in_app(db, org, days=12)

    assert refresh_organization(db, org) == 1
    (first,) = incidents(db, org)
    assert refresh_organization(db, org) == 0
    assert refresh_organization(db, org) == 0

    (again,) = incidents(db, org)
    assert again.id == first.id
    assert (again.status, again.priority) == ("open", "high")


def test_the_same_incident_turns_urgent_when_seven_days_remain(db: Session, clock: Clock) -> None:
    org = organization(db)
    sign_in_app(db, org, days=20)
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    incident_id, source_key = incident.id, incident.source_key
    assert (incident.priority, incident.risk_level) == ("high", "medium")

    clock.advance(12)  # 8 days left: still only high
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    assert (incident.priority, incident.risk_level) == ("high", "medium")
    assert "expire dans 8 jours, le 09/01/2027" in incident.cause

    clock.advance(1)  # 7 days left
    assert refresh_organization(db, org) == 0
    (incident,) = incidents(db, org)
    assert (incident.id, incident.source_key) == (incident_id, source_key)
    assert (incident.status, incident.priority, incident.risk_level) == ("open", "urgent", "high")
    assert "expire dans 7 jours, le 09/01/2027" in incident.cause
    assert incident.evidence["days_left"] == 7

    clock.advance(8)  # the day after the end
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    assert incident.id == incident_id
    assert (incident.status, incident.priority) == ("open", "urgent")
    assert "a expiré le 09/01/2027" in incident.cause
    assert incident.evidence["days_left"] == -1


def test_an_incident_someone_is_working_on_is_raised_to_urgent_too(
    db: Session, clock: Clock
) -> None:
    org = organization(db)
    sign_in_app(db, org, days=10)
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    incident.status = "in_progress"
    someone = holder(db, org)
    incident.locked_by = someone
    db.flush()

    clock.advance(5)
    refresh_organization(db, org)

    assert (incident.status, incident.priority) == ("in_progress", "urgent")
    assert incident.locked_by == someone
    assert incident.resolution is None


def test_a_secret_entering_the_last_month_raises_its_incident_then(
    db: Session, clock: Clock
) -> None:
    org = organization(db)
    sign_in_app(db, org, days=31)
    assert refresh_organization(db, org) == 0

    clock.advance(1)

    assert refresh_organization(db, org) == 1
    (incident,) = incidents(db, org)
    assert incident.priority == "high" and incident.evidence["days_left"] == 30


# --- Renewal -----------------------------------------------------------------------------


def test_a_later_end_date_closes_the_incident_as_renewed(db: Session, clock: Clock) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=10)
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    incident.locked_by = holder(db, org)
    incident.locked_at = NOW
    db.flush()

    row.secret_expires_on = TODAY + timedelta(days=730)
    db.flush()

    assert refresh_organization(db, org) == 0
    (incident,) = incidents(db, org)
    assert incident.status == "resolved"
    assert incident.resolution == SECRET_RENEWED
    assert incident.resolved_at == clock.now
    assert (incident.locked_by, incident.locked_at) == (None, None)
    assert incident.source_key.endswith(":2026-12-30")


def test_a_corrected_date_still_within_the_month_replaces_the_incident(db: Session) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=3)
    refresh_organization(db, org)

    row.secret_expires_on = TODAY + timedelta(days=25)
    db.flush()
    refresh_organization(db, org)

    old, new = incidents(db, org)
    assert (old.source_key, old.status, old.resolution) == (
        f"oauth-secret:{row.id}:2026-12-23",
        "resolved",
        SECRET_RENEWED,
    )
    assert (new.source_key, new.status, new.priority) == (
        f"oauth-secret:{row.id}:2027-01-14",
        "open",
        "high",
    )


def test_clearing_the_end_date_closes_the_incident(db: Session) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=-2)
    refresh_organization(db, org)

    row.secret_expires_on = None
    db.flush()
    refresh_organization(db, org)

    (incident,) = incidents(db, org)
    assert (incident.status, incident.resolution) == ("resolved", SECRET_RENEWED)


def test_the_alert_comes_back_when_the_same_end_date_is_set_again(db: Session) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=5)
    expires = row.secret_expires_on
    refresh_organization(db, org)
    row.secret_expires_on = None
    db.flush()
    refresh_organization(db, org)

    row.secret_expires_on = expires
    db.flush()
    refresh_organization(db, org)

    (incident,) = incidents(db, org)
    assert (incident.status, incident.resolution, incident.resolved_at) == ("open", None, None)
    assert incident.priority == "urgent"


def test_removing_the_application_closes_the_incident(db: Session) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=4)
    refresh_organization(db, org)

    db.delete(row)
    db.flush()
    refresh_organization(db, org)

    (incident,) = incidents(db, org)
    assert (incident.status, incident.resolution) == ("resolved", SECRET_RENEWED)


def test_an_incident_resolved_by_hand_is_not_reopened(db: Session, clock: Clock) -> None:
    org = organization(db)
    sign_in_app(db, org, days=20)
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    incident.status = "resolved"
    incident.resolution = "Renouvellement planifié avec l’informatique."
    incident.resolved_at = clock.now
    db.flush()

    assert refresh_organization(db, org) == 0
    clock.advance(17)  # 3 days left: would be urgent
    assert refresh_organization(db, org) == 0

    (incident,) = incidents(db, org)
    assert incident.status == "resolved"
    assert incident.resolution == "Renouvellement planifié avec l’informatique."
    assert incident.resolved_at == NOW
    assert incident.priority == "high"


def test_an_incident_resolved_by_hand_keeps_its_words_once_the_secret_is_renewed(
    db: Session,
) -> None:
    org = organization(db)
    row = sign_in_app(db, org, days=6)
    refresh_organization(db, org)
    (incident,) = incidents(db, org)
    incident.status = "resolved"
    incident.resolution = "Fait."
    db.flush()

    row.secret_expires_on = TODAY + timedelta(days=365)
    db.flush()
    refresh_organization(db, org)

    (incident,) = incidents(db, org)
    assert incident.resolution == "Fait."


# --- Tenant isolation --------------------------------------------------------------------


def test_the_secret_of_one_organization_never_alerts_another(db: Session) -> None:
    first, second = organization(db, "first"), organization(db, "second")
    first_app = sign_in_app(db, first, days=5)
    second_app = sign_in_app(db, second, days=25)

    assert refresh_organization(db, first) == 1
    assert incidents(db, second) == []
    assert refresh_organization(db, second) == 1

    (mine,) = incidents(db, first)
    (theirs,) = incidents(db, second)
    assert mine.source_key == f"oauth-secret:{first_app.id}:2026-12-25"
    assert theirs.source_key == f"oauth-secret:{second_app.id}:2027-01-14"
    assert (mine.priority, theirs.priority) == ("urgent", "high")


def test_renewing_in_one_organization_leaves_the_incident_of_another_open(db: Session) -> None:
    first, second = organization(db, "first"), organization(db, "second")
    first_app = sign_in_app(db, first, days=5)
    sign_in_app(db, second, days=5)
    refresh_organization(db, first)
    refresh_organization(db, second)

    first_app.secret_expires_on = TODAY + timedelta(days=700)
    db.flush()
    refresh_organization(db, first)
    refresh_organization(db, second)

    (closed,) = incidents(db, first)
    (kept,) = incidents(db, second)
    assert (closed.status, closed.resolution) == ("resolved", SECRET_RENEWED)
    assert (kept.status, kept.resolution, kept.priority) == ("open", None, "urgent")


# --- Settings API ------------------------------------------------------------------------


@pytest.fixture
def factory(clock: Clock, monkeypatch: pytest.MonkeyPatch) -> sessionmaker[Session]:
    for name in (
        "google_oauth_client_id",
        "google_oauth_client_secret",
        "microsoft_oauth_client_id",
        "microsoft_oauth_client_secret",
    ):
        monkeypatch.setattr(credentials.settings, name, "")
    monkeypatch.setattr(credentials.settings, "frontend_origin", "https://mailpilot.example")
    monkeypatch.setattr(credentials.settings, "fernet_key", Fernet.generate_key().decode())
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)


@pytest.fixture
def login(factory: sessionmaker[Session]) -> Iterator[Callable[[str], TestClient]]:
    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def sign_in(user_id: str) -> TestClient:
        def override_user() -> models.User:
            with factory() as db:
                return db.get(models.User, user_id)

        app.dependency_overrides[current_user] = override_user
        client = TestClient(app)
        client.cookies.set("csrf_token", CSRF["x-csrf-token"])
        return client

    app.dependency_overrides[get_db] = override_db
    try:
        yield sign_in
    finally:
        app.dependency_overrides.clear()


def member(factory: sessionmaker[Session], slug: str = "acme", role: str = "admin") -> models.User:
    with factory() as db:
        user = models.User(
            organization_id=organization(db, slug),
            email=f"{role}@{slug}.example",
            full_name=role,
            password_hash="x",
            role=role,
        )
        db.add(user)
        db.commit()
        return user


def save(client: TestClient, provider: str = "microsoft", **body: object):
    payload = {"client_id": "app-id", "client_secret": "s3cret-value", "tenant": "tenant-id"}
    return client.put(f"{URL}/{provider}", json=payload | body, headers=CSRF)


def listed(client: TestClient) -> dict[str, dict]:
    response = client.get(URL)
    assert response.status_code == 200
    return {item["provider"]: item for item in response.json()}


def test_the_end_date_is_saved_and_given_back_with_the_days_left(factory, login) -> None:
    client = login(member(factory).id)

    response = save(client, secret_expires_on="2027-01-10")

    assert response.status_code == 200
    saved = response.json()
    assert (saved["secret_expires_on"], saved["secret_days_left"]) == ("2027-01-10", 21)
    assert "s3cret-value" not in response.text
    apps = listed(client)
    assert apps["microsoft"]["secret_expires_on"] == "2027-01-10"
    assert apps["microsoft"]["secret_days_left"] == 21
    with factory() as db:
        row = db.scalar(select(models.OAuthAppCredential))
        assert row is not None and row.secret_expires_on == date(2027, 1, 10)


@pytest.mark.parametrize(
    ("expires", "days_left"),
    [("2026-12-20", 0), ("2026-12-21", 1), ("2026-12-19", -1), ("2026-11-20", -30)],
)
def test_the_days_left_reach_zero_on_the_day_and_go_negative_after(
    factory, login, expires: str, days_left: int
) -> None:
    client = login(member(factory).id)

    assert save(client, secret_expires_on=expires).status_code == 200

    assert listed(client)["microsoft"]["secret_days_left"] == days_left


def test_the_days_left_follow_the_calendar(factory, login, clock: Clock) -> None:
    client = login(member(factory).id)
    save(client, secret_expires_on="2027-01-10")

    clock.advance(20)
    assert listed(client)["microsoft"]["secret_days_left"] == 1
    clock.advance(2)
    assert listed(client)["microsoft"]["secret_days_left"] == -1


def test_a_null_end_date_clears_the_saved_one(factory, login) -> None:
    client = login(member(factory).id)
    save(client, secret_expires_on="2027-01-10")

    response = save(client, client_secret=None, secret_expires_on=None)

    assert response.status_code == 200
    cleared = response.json()
    assert (cleared["secret_expires_on"], cleared["secret_days_left"]) == (None, None)
    assert cleared["has_secret"] is True
    with factory() as db:
        row = db.scalar(select(models.OAuthAppCredential))
        assert row is not None and row.secret_expires_on is None


@pytest.mark.parametrize(
    "value", ["31/12/2026", "2026-13-01", "2026-02-30", "bientôt", "", 20261231.5, True]
)
def test_an_invalid_end_date_is_refused_and_saves_nothing(factory, login, value: object) -> None:
    client = login(member(factory).id)

    response = save(client, secret_expires_on=value)

    assert response.status_code == 422
    with factory() as db:
        assert db.scalar(select(models.OAuthAppCredential)) is None


def test_an_invalid_end_date_leaves_the_saved_one_untouched(factory, login) -> None:
    client = login(member(factory).id)
    save(client, secret_expires_on="2027-01-10")

    assert save(client, secret_expires_on="demain").status_code == 422

    assert listed(client)["microsoft"]["secret_expires_on"] == "2027-01-10"


def test_applications_without_an_end_date_return_nulls(factory, login) -> None:
    client = login(member(factory).id)
    nothing_saved = listed(client)
    assert nothing_saved["microsoft"]["secret_expires_on"] is None
    assert nothing_saved["microsoft"]["secret_days_left"] is None

    response = save(client, provider="gmail")

    assert response.status_code == 200
    google = listed(client)["gmail"]
    assert google["configured"] is True
    assert (google["secret_expires_on"], google["secret_days_left"]) == (None, None)


def test_the_end_date_of_one_organization_is_not_shown_to_another(factory, login) -> None:
    owner, stranger = member(factory, "acme"), member(factory, "globex")
    save(login(owner.id), secret_expires_on="2027-01-10")

    theirs = listed(login(stranger.id))["microsoft"]

    assert (theirs["secret_expires_on"], theirs["secret_days_left"]) == (None, None)


def test_a_date_saved_through_the_api_raises_the_incident(factory, login) -> None:
    admin = member(factory)
    client = login(admin.id)
    save(client, secret_expires_on="2026-12-24")

    with factory() as db:
        assert refresh_organization(db, admin.organization_id) == 1
        (incident,) = incidents(db, admin.organization_id)
        assert (incident.exception_type, incident.priority) == ("credential_expiring", "urgent")
        assert "expire dans 4 jours, le 24/12/2026" in incident.cause
        db.commit()

    save(client, client_secret="new-secret", secret_expires_on="2028-12-24")

    with factory() as db:
        assert refresh_organization(db, admin.organization_id) == 0
        (incident,) = incidents(db, admin.organization_id)
        assert (incident.status, incident.resolution) == ("resolved", SECRET_RENEWED)


# --- Rejection audit ---------------------------------------------------------------------


def test_a_sent_rejection_is_audited_as_a_rejection_notice(
    factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    @contextmanager
    def smtp(*_args: object) -> Iterator[SimpleNamespace]:
        yield SimpleNamespace(send_message=lambda message: None)

    monkeypatch.setattr(mail, "_smtp_login", smtp)
    monkeypatch.setattr(mail, "cipher", lambda: SimpleNamespace(decrypt=lambda _: b"secret"))
    admin = member(factory)
    with factory() as db:
        box = models.Mailbox(
            organization_id=admin.organization_id,
            name="Facturation",
            email_address="facturation@cabinet.example",
            host="imap.example",
            username="facturation@cabinet.example",
            encrypted_password="x",
        )
        case_type = models.CaseType(organization_id=admin.organization_id, name="Fournisseur")
        db.add_all([box, case_type])
        db.flush()
        case = models.Case(
            organization_id=admin.organization_id,
            case_type_id=case_type.id,
            mailbox_id=box.id,
            external_reference="SUP-7",
            title="Dossier SUP-7",
            sender_email="lea@fournisseur.example",
        )
        db.add(case)
        db.commit()

        result = mail.send_missing_information(
            db, box, case, [], admin.id, "Le RIB ne correspond pas.", notification_type="rejected"
        )
        db.flush()

        assert result.get("status") == "sent"
        events = db.scalars(select(models.AuditEvent.event_type)).all()
        assert events.count("rejection_notice_sent") == 1
        assert "information_request_sent" not in events
