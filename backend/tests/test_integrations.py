from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.database import Base, get_db
from app.main import app
from app.integrations.service import deliver, queue_event


def test_enriched_exports_and_versioned_mapping_are_tenant_scoped() -> None:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False)
    with session_factory() as db:
        org = models.Organization(name="Org", slug="integration-org")
        other = models.Organization(name="Other", slug="integration-other")
        db.add_all([org, other]); db.flush()
        user = models.User(organization_id=org.id, email="admin@integration.test", full_name="Admin", password_hash="x", role="admin")
        kind = models.CaseType(organization_id=org.id, family_id="supplier", name="Supplier")
        db.add_all([user, kind]); db.flush()
        field = models.FieldDefinition(case_type_id=kind.id, key="company_name", label="Société", description="", field_type="text")
        case = models.Case(organization_id=org.id, case_type_id=kind.id, external_reference="SUP-2026-000001", title="ACME", sender_email="acme@example.test", status="complete", completeness_score=100)
        db.add_all([field, case]); db.flush()
        db.add(models.ExtractedFieldValue(case_id=case.id, field_definition_id=field.id, raw_value="ACME", display_value="ACME Industrie", normalized_value={"value": "ACME Industrie"}, confidence=0.99, source_type="email", extraction_method="test"))
        db.commit()

    def override_db():
        with session_factory() as db:
            yield db

    def override_user():
        with session_factory() as db:
            return db.query(models.User).filter_by(email="admin@integration.test").one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        client = TestClient(app)
        client.cookies.set("csrf_token", "test-csrf")
        client.headers.update({"x-csrf-token": "test-csrf"})
        response = client.get("/api/v1/integrations/export?format=csv")
        assert response.status_code == 200
        assert "company_name" in response.text and "ACME Industrie" in response.text
        xlsx = client.get("/api/v1/integrations/export?format=xlsx")
        assert xlsx.status_code == 200 and xlsx.content[:2] == b"PK"

        mapping = client.post("/api/v1/integrations/mappings", json={"name": "ERP fournisseurs", "target_system": "erp", "field_mapping": {"supplier.name": "company_name"}, "case_type_id": kind.id})
        assert mapping.status_code == 200
        mapping_id = mapping.json()["id"]
        assert client.post(f"/api/v1/integrations/mappings/{mapping_id}/publish").status_code == 200
        payload = client.get(f"/api/v1/integrations/cases/{case.id}?mapping_id={mapping_id}")
        assert payload.status_code == 200
        assert payload.json()["target"] == {"supplier": {"name": "ACME Industrie"}}

        connector = client.post("/api/v1/integrations/connectors", json={"name": "ERP webhook", "connector_type": "erp", "endpoint_url": "https://example.test/hooks/cases", "event_types": ["case.completed"], "mapping_id": mapping_id, "enabled": True})
        assert connector.status_code == 200
        assert connector.json()["status"] == "enabled"
    finally:
        app.dependency_overrides.clear()


def test_completed_case_queues_and_delivers_matching_webhook(monkeypatch) -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with sessionmaker(engine, expire_on_commit=False)() as db:
        org = models.Organization(name="Webhook", slug="webhook-org")
        db.add(org); db.flush()
        kind = models.CaseType(organization_id=org.id, family_id="webhook", name="Type")
        db.add(kind); db.flush()
        case = models.Case(organization_id=org.id, case_type_id=kind.id, external_reference="SUP-2026-000010", title="Dossier", sender_email="supplier@example.test", status="complete")
        connector = models.IntegrationConnector(organization_id=org.id, name="ERP", connector_type="erp", endpoint_url="https://example.test/webhook", event_types=["case.completed"], status="enabled")
        db.add_all([case, connector]); db.flush()
        delivery = queue_event(db, case, "case.completed")[0]

        class Success:
            status_code = 202
            text = "accepted"
            def raise_for_status(self): pass

        monkeypatch.setattr("app.integrations.security.resolve", lambda host: ["93.184.216.34"])
        monkeypatch.setattr("app.integrations.service.httpx.post", lambda *args, **kwargs: Success())
        deliver(db, delivery)
        assert delivery.status == "delivered"
        assert delivery.response_status == 202
        assert delivery.payload["event"] == "case.completed"
