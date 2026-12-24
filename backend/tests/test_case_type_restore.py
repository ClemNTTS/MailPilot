"""Which version of a case type is in force, and going back to an earlier one."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from app import mail, models
from app.api.dependencies import current_user
from app.database import get_db
from app.main import app
from app.mail import ingest_raw_message

FIELD = {"key": "siret", "label": "SIRET", "description": "Le SIRET du fournisseur"}
MESSAGE = b"From: lea@fournisseur.example\r\nSubject: Nouveau fournisseur\r\n\r\nBonjour"


@pytest.fixture
def api(database_engine: Engine, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setattr(mail, "put", lambda *args, **kwargs: None)
    factory = sessionmaker(database_engine, expire_on_commit=False)
    with factory() as db:
        organization = models.Organization(name="Org", slug="restore")
        db.add(organization)
        db.flush()
        db.add(
            models.User(
                organization_id=organization.id,
                email="admin@example.com",
                full_name="Admin",
                password_hash="test",
                role="admin",
            )
        )
        db.commit()

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def override_user() -> models.User:
        with factory() as db:
            return db.query(models.User).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    # The check that the browser sent the form itself stays on, as for a real screen.
    client = TestClient(app, cookies={"csrf_token": "t"}, headers={"x-csrf-token": "t"})
    client.factory = factory  # type: ignore[attr-defined]
    try:
        yield client
    finally:
        app.dependency_overrides.clear()


def two_versions(api: TestClient) -> tuple[dict, dict]:
    """A type published as v1, attached to a mailbox, then published again as v2."""
    first = api.post(
        "/api/v1/case-types",
        json={"name": "Fournisseur", "description": "Référencement d'un fournisseur"},
    ).json()
    assert api.post(f"/api/v1/case-types/{first['id']}/fields", json=FIELD).status_code == 200
    assert api.post(f"/api/v1/case-types/{first['id']}/publish").status_code == 200
    with api.factory() as db:  # type: ignore[attr-defined]
        organization = db.scalar(select(models.Organization))
        db.add(
            models.Mailbox(
                organization_id=organization.id,
                name="Fournisseurs",
                email_address="fournisseurs@cabinet.example",
                host="imap.example",
                username="fournisseurs@cabinet.example",
                encrypted_password="x",
                case_type_id=first["id"],
            )
        )
        db.commit()
    second = api.post(f"/api/v1/case-types/{first['id']}/versions").json()
    assert api.post(f"/api/v1/case-types/{second['id']}/publish").status_code == 200
    return first, second


def new_case_type_id(api: TestClient) -> str:
    with api.factory() as db:  # type: ignore[attr-defined]
        mailbox = db.scalar(select(models.Mailbox))
        case, created = ingest_raw_message(db, mailbox, MESSAGE)
        assert created and case
        db.rollback()
        return case.case_type_id


def test_the_version_in_force_is_named_in_the_list_and_on_each_version(api: TestClient) -> None:
    first, second = two_versions(api)
    draft = api.post(f"/api/v1/case-types/{second['id']}/versions").json()

    listed = api.get("/api/v1/case-types").json()["items"]
    assert [(item["version"], item["status"]) for item in listed] == [(3, "draft")]
    # The card shows the latest version, a draft here: what is in force is said beside it.
    assert listed[0]["active_version"] == 2
    assert listed[0]["active_version_id"] == second["id"]

    versions = api.get(f"/api/v1/case-types/{draft['id']}/versions").json()["items"]
    assert [(item["version"], item["is_active"]) for item in versions] == [
        (3, False),
        (2, True),
        (1, False),
    ]
    assert {item["active_version"] for item in versions} == {2}
    assert api.get(f"/api/v1/case-types/{first['id']}").json()["active_version"] == 2


def test_going_back_to_an_earlier_version_makes_new_cases_use_it(api: TestClient) -> None:
    first, second = two_versions(api)
    assert new_case_type_id(api) == second["id"]

    restored = api.post(f"/api/v1/case-types/{first['id']}/activate")

    assert restored.status_code == 200
    assert restored.json()["is_active"] is True and restored.json()["active_version"] == 1
    assert api.get(f"/api/v1/case-types/{second['id']}").json()["is_active"] is False
    assert new_case_type_id(api) == first["id"]
    # The list shows the version in force, not the latest one, which it replaced.
    listed = api.get("/api/v1/case-types").json()["items"]
    assert [(item["id"], item["description"]) for item in listed] == [
        (first["id"], first["description"])
    ]
    with api.factory() as db:  # type: ignore[attr-defined]
        event = db.scalar(
            select(models.AuditEvent).where(
                models.AuditEvent.event_type == "case_type_version_restored"
            )
        )
        assert event and event.entity_id == first["id"] and event.user_id
        assert event.previous_value == {"version": 2, "id": second["id"]}
        assert event.new_value == {"version": 1, "mailboxes_migrated": 1}


def test_only_a_published_version_of_the_organization_is_put_back_in_force(
    api: TestClient,
) -> None:
    first, second = two_versions(api)
    draft = api.post(f"/api/v1/case-types/{second['id']}/versions").json()

    refused = api.post(f"/api/v1/case-types/{draft['id']}/activate")
    assert refused.status_code == 409
    assert refused.json()["code"] == "case_type_version_not_published"
    # Already in force: nothing to do, and nothing written to the journal.
    assert api.post(f"/api/v1/case-types/{second['id']}/activate").status_code == 200
    with api.factory() as db:  # type: ignore[attr-defined]
        other = models.Organization(name="Autre", slug="restore-other")
        db.add(other)
        db.flush()
        foreign = models.CaseType(
            organization_id=other.id, name="Ailleurs", status="published", is_active=False
        )
        db.add(foreign)
        db.commit()
        assert api.post(f"/api/v1/case-types/{foreign.id}/activate").status_code == 403
        assert not db.scalar(
            select(models.AuditEvent).where(
                models.AuditEvent.event_type == "case_type_version_restored"
            )
        )
