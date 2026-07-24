from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.database import Base, get_db
from app.main import app


def test_case_type_list_serializes_sqlalchemy_models() -> None:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False)
    with session_factory() as db:
        organization = models.Organization(name="Org", slug="api-case-types")
        db.add(organization)
        db.flush()
        user = models.User(
            organization_id=organization.id,
            email="admin@example.com",
            full_name="Admin",
            password_hash="test",
            role="admin",
        )
        db.add(user)
        db.add(
            models.CaseType(
                organization_id=organization.id,
                family_id="family-1",
                name="Fournisseur",
                response_templates={
                    "incomplete": {
                        "subject": "[{{reference}}] Pièces",
                        "body": "{{missing_fields}}",
                    }
                },
                decision_rules={"minimum_completeness": 90},
            )
        )
        db.commit()

    def override_db():
        with session_factory() as db:
            yield db

    def override_user():
        with session_factory() as db:
            return db.query(models.User).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        response = TestClient(app).get("/api/v1/case-types")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    assert payload["items"][0]["response_templates"]["incomplete"]["subject"].startswith("[")
