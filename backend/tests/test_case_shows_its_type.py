"""The page of a case says which type, and which version of it, the case was handled with."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app import models
from app.api.dependencies import current_user
from app.database import get_db
from app.main import app


@pytest.fixture
def api(database_engine: Engine) -> Iterator[tuple[TestClient, sessionmaker[Session]]]:
    factory = sessionmaker(database_engine, expire_on_commit=False)

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def override_user() -> models.User:
        with factory() as db:
            return db.query(models.User).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        yield TestClient(app), factory
    finally:
        app.dependency_overrides.clear()


def test_a_case_names_its_type_and_the_version_applied(
    api: tuple[TestClient, sessionmaker[Session]],
) -> None:
    client, factory = api
    with factory() as db:
        organization = models.Organization(name="Org", slug="case-type-shown")
        db.add(organization)
        db.flush()
        db.add(
            models.User(
                organization_id=organization.id,
                email="operateur@example.com",
                full_name="Opératrice",
                password_hash="x",
                # Reads cases, not the configuration: the name and version still show.
                role="operator",
            )
        )
        first = models.CaseType(
            organization_id=organization.id, name="Fournisseur", status="published", version=1
        )
        db.add(first)
        db.flush()
        second = models.CaseType(
            organization_id=organization.id,
            family_id=first.family_id,
            name="Fournisseur",
            status="published",
            version=2,
            is_active=True,
        )
        db.add(second)
        case = models.Case(
            organization_id=organization.id,
            case_type_id=first.id,
            external_reference="SUP-2026-000001",
            title="Nouveau fournisseur",
            sender_email="lea@fournisseur.example",
        )
        db.add(case)
        db.commit()
        case_id, first_id = case.id, first.id

    answer = client.get(f"/api/v1/cases/{case_id}")

    assert answer.status_code == 200, answer.text
    assert answer.json()["case_type"] == {
        "id": first_id,
        "name": "Fournisseur",
        "version": 1,
        # The case keeps the version it was handled with; new cases use another one.
        "is_active": False,
        "active_version": 2,
    }
