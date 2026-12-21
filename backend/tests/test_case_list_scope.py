"""The work list leaves finished cases out, says how many, and never hides a status asked for."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.cases.router import FINISHED_STATUSES
from app.database import Base, get_db
from app.main import app

STATUSES = [
    "received",
    "incomplete",
    "warning_sent",
    "human_review",
    "blocked",
    "complete",
    "approved",
    "rejected",
]


@pytest.fixture
def client() -> Iterator[TestClient]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        organization = models.Organization(name="Acme", slug="acme")
        other = models.Organization(name="Autre", slug="autre")
        db.add_all([organization, other])
        db.flush()
        user = models.User(
            organization_id=organization.id,
            email="operator@acme.example",
            full_name="Opérateur",
            password_hash="x",
            role="operator",
        )
        kind = models.CaseType(organization_id=organization.id, family_id="family", name="Type")
        db.add_all([user, kind])
        db.flush()
        for index, status in enumerate(STATUSES):
            db.add(
                models.Case(
                    organization_id=organization.id,
                    case_type_id=kind.id,
                    external_reference=f"SUP-{index}",
                    title=f"Dossier {status}",
                    sender_email="a@example.com",
                    status=status,
                )
            )
        db.add(
            models.Case(
                organization_id=other.id,
                case_type_id=kind.id,
                external_reference="SUP-OTHER",
                title="Dossier complete",
                sender_email="b@example.com",
                status="complete",
            )
        )
        db.commit()
        user_id = user.id

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def override_user() -> models.User:
        with factory() as db:
            return db.get(models.User, user_id)

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def statuses(payload: dict) -> set[str]:
    return {item["status"] for item in payload["items"]}


def test_without_scope_every_case_is_listed(client: TestClient) -> None:
    payload = client.get("/api/v1/cases").json()
    assert payload["total"] == len(STATUSES)
    assert payload["finished_hidden"] == 0


def test_open_scope_leaves_finished_cases_out_and_counts_them(client: TestClient) -> None:
    payload = client.get("/api/v1/cases", params={"scope": "open"}).json()
    assert statuses(payload) == set(STATUSES) - set(FINISHED_STATUSES)
    assert payload["total"] == 5
    # Three finished cases of this organization; the other tenant's one is not counted.
    assert payload["finished_hidden"] == 3


def test_open_scope_pages_over_open_cases_only(client: TestClient) -> None:
    first = client.get("/api/v1/cases", params={"scope": "open", "page_size": 2}).json()
    third = client.get("/api/v1/cases", params={"scope": "open", "page_size": 2, "page": 3}).json()
    assert (first["total"], len(first["items"]), len(third["items"])) == (5, 2, 1)


def test_a_status_asked_for_wins_over_the_open_scope(client: TestClient) -> None:
    payload = client.get(
        "/api/v1/cases", params={"scope": "open", "status": "complete,approved"}
    ).json()
    assert statuses(payload) == {"complete", "approved"}
    assert payload["finished_hidden"] == 0


def test_search_in_open_scope_reports_the_finished_match(client: TestClient) -> None:
    payload = client.get("/api/v1/cases", params={"scope": "open", "q": "Dossier complete"}).json()
    assert payload["total"] == 0
    assert payload["finished_hidden"] == 1


def test_export_follows_the_open_scope(client: TestClient) -> None:
    everything = client.get("/api/v1/integrations/export", params={"format": "json"}).json()
    work_list = client.get(
        "/api/v1/integrations/export", params={"format": "json", "scope": "open"}
    ).json()
    assert everything["total"] == len(STATUSES)
    assert work_list["total"] == 5
    assert {row["status"] for row in work_list["items"]}.isdisjoint(FINISHED_STATUSES)
