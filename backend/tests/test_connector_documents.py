"""Connectors that send a generated document: wire format, failures, tenant isolation."""

import base64
import hashlib
import hmac
import json
from datetime import timedelta
from io import BytesIO

import pytest
from cryptography.fernet import Fernet
from docx import Document
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.database import Base, get_db, settings, utcnow
from app.integrations import service
from app.main import app

PUBLIC = ["93.184.216.34"]
SECRET = "a-signing-secret-of-32-characters"


def docx(text: str) -> bytes:
    output = BytesIO()
    document = Document()
    document.add_paragraph(text)
    document.save(output)
    return output.getvalue()


class World:
    """One organization with a finished case, a published template and a receiver."""

    def __init__(self, factory: sessionmaker, files: dict[str, bytes]) -> None:
        self.factory = factory
        self.files = files
        self.sent: list[dict] = []
        self.answer: tuple[int, str] = (200, "ok")
        self.db: Session = factory()
        self.org = self.organization("main")
        self.other = self.organization("other")
        self.admin = self.user(self.org, "admin")
        self.kind = self.case_type(self.org, "supplier")
        self.case = self.finished_case(self.org, self.kind, "SUP-2026-000001")
        self.template = self.published(self.org, "Fiche fournisseur")
        self.db.commit()

    def organization(self, slug: str) -> models.Organization:
        item = models.Organization(name=slug, slug=f"doc-{slug}")
        self.db.add(item)
        self.db.flush()
        return item

    def user(self, org: models.Organization, role: str) -> models.User:
        item = models.User(
            organization_id=org.id,
            email=f"{role}@{org.slug}.test",
            full_name=role,
            password_hash="x",
            role=role,
        )
        self.db.add(item)
        self.db.flush()
        return item

    def case_type(self, org: models.Organization, family: str) -> models.CaseType:
        item = models.CaseType(
            organization_id=org.id, family_id=f"{org.slug}-{family}", name=family, is_active=True
        )
        self.db.add(item)
        self.db.flush()
        self.db.add(
            models.FieldDefinition(
                case_type_id=item.id,
                key="company_name",
                label="Société",
                description="",
                field_type="text",
            )
        )
        self.db.flush()
        return item

    def finished_case(
        self, org: models.Organization, kind: models.CaseType, reference: str
    ) -> models.Case:
        item = models.Case(
            organization_id=org.id,
            case_type_id=kind.id,
            external_reference=reference,
            title="ACME",
            sender_email="acme@example.test",
            status="complete",
        )
        self.db.add(item)
        self.db.flush()
        field = self.db.scalar(
            select(models.FieldDefinition).where(models.FieldDefinition.case_type_id == kind.id)
        )
        self.db.add(
            models.ExtractedFieldValue(
                case_id=item.id,
                field_definition_id=field.id,
                raw_value="ACME",
                display_value="ACME Industrie",
                normalized_value={"value": "ACME Industrie"},
                confidence=0.99,
                source_type="email",
                extraction_method="test",
            )
        )
        self.db.flush()
        return item

    def published(
        self,
        org: models.Organization,
        name: str,
        mapping: dict | None = None,
        status: str = "published",
        version: int = 1,
    ) -> models.DocumentTemplate:
        key = f"{org.id}/templates/{name}-{version}.docx"
        self.files[key] = docx("Fournisseur {{company_name}} — {{case.reference}}")
        item = models.DocumentTemplate(
            organization_id=org.id,
            name=name,
            file_type="docx",
            original_filename="fiche.docx",
            storage_key=key,
            detected_variables=["case.reference", "company_name"],
            variable_mapping=(
                {"case.reference": "case.reference", "company_name": "company_name"}
                if mapping is None
                else mapping
            ),
            status=status,
            version=version,
            security_status="not_enabled",
        )
        self.db.add(item)
        self.db.flush()
        return item

    def connector(self, **changes) -> models.IntegrationConnector:
        values = {
            "organization_id": self.org.id,
            "name": "GED",
            "endpoint_url": "https://ged.example.com/hook",
            "event_types": ["case.completed"],
            "status": "enabled",
            "payload_kind": "document",
            "template_id": self.template.id,
            "encrypted_secret": service.cipher().encrypt(SECRET.encode()).decode(),
        }
        values.update(changes)
        item = models.IntegrationConnector(**values)
        self.db.add(item)
        self.db.commit()
        return item

    def body(self) -> dict:
        return json.loads(self.sent[-1]["body"])

    def client(self, user: models.User | None = None) -> TestClient:
        user = user or self.admin

        def override_db():
            with self.factory() as db:
                yield db

        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[current_user] = lambda: user
        client = TestClient(app)
        client.cookies.set("csrf_token", "test-csrf")
        client.headers.update({"x-csrf-token": "test-csrf"})
        return client


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    files: dict[str, bytes] = {}
    item = World(factory, files)

    def post(url: str, body: bytes, headers: dict[str, str]) -> tuple[int, str]:
        item.sent.append({"url": url, "body": body, "headers": headers})
        return item.answer

    # The generation task opens its own session and reads/writes object storage.
    monkeypatch.setattr("app.database.SessionLocal", factory)
    monkeypatch.setattr("app.storage.get", lambda key: files[key])
    monkeypatch.setattr("app.storage.put", lambda key, data, *args: files.__setitem__(key, data))
    monkeypatch.setattr("app.integrations.security.resolve", lambda host: PUBLIC)
    monkeypatch.setattr(service, "_post", post)
    try:
        yield item
    finally:
        app.dependency_overrides.clear()
        item.db.close()


def test_a_finished_case_sends_the_filled_document_signed(world: World) -> None:
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    # Queuing is cheap: nothing is generated and nothing leaves before the delivery task.
    assert not world.sent and delivery.generated_document_id is None
    assert world.db.scalar(select(models.GeneratedDocument)) is None

    service.deliver(world.db, delivery)
    assert delivery.status == "delivered", delivery.error
    body = world.body()
    assert body["event"] == "case.completed" and "test" not in body
    assert body["data"]["case"]["reference"] == "SUP-2026-000001"
    document = body["document"]
    content = base64.b64decode(document["content"])
    assert document["filename"] == "SUP-2026-000001-Fiche fournisseur.docx"
    assert document["content_type"].endswith("wordprocessingml.document")
    assert document["size"] == len(content)
    assert document["sha256"] == hashlib.sha256(content).hexdigest()
    assert Document(BytesIO(content)).paragraphs[0].text == (
        "Fournisseur ACME Industrie — SUP-2026-000001"
    )
    # The signature covers the timestamp and the exact bytes sent, document included.
    headers = world.sent[-1]["headers"]
    expected = hmac.new(
        SECRET.encode(),
        headers["x-mailpilot-timestamp"].encode() + b"." + world.sent[-1]["body"],
        hashlib.sha256,
    ).hexdigest()
    assert headers["x-mailpilot-signature"] == f"sha256={expected}"
    # The document is recorded on the case; the file is not copied into the delivery row.
    generated = world.db.get(models.GeneratedDocument, delivery.generated_document_id)
    assert generated.case_id == world.case.id and generated.generation_status == "completed"
    assert "content" not in delivery.payload["document"]
    assert delivery.payload["document"]["sha256"] == document["sha256"]


def test_a_retry_sends_the_document_already_generated(world: World) -> None:
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.answer = (503, "busy")
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and delivery.error == (
        "Le destinataire a répondu avec le code 503."
    )
    assert delivery.attempt_count == 1 and delivery.response_body == "busy"
    world.answer = (200, "ok")
    service.deliver(world.db, delivery)
    assert delivery.status == "delivered" and delivery.error is None
    assert len(world.db.scalars(select(models.GeneratedDocument)).all()) == 1


def test_a_missing_variable_fails_the_delivery_with_a_french_reason(world: World) -> None:
    world.template.variable_mapping = {"company_name": "company_name"}
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and not world.sent
    assert delivery.error.startswith("Le document n’a pas pu être généré")
    # The administrator is told where to fix it.
    assert "Templates" in delivery.error and "Mapping des variables" in delivery.error
    assert "« Fiche fournisseur »" in delivery.error
    # Trying again cannot help until the template is fixed: no automatic retry.
    assert delivery.attempt_count == service.MAX_ATTEMPTS


def test_generation_errors_are_reported_on_the_delivery(world: World) -> None:
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    del world.files[world.template.storage_key]
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and not world.sent
    assert delivery.error.startswith("Le document n’a pas pu être généré")
    failed = world.db.get(models.GeneratedDocument, delivery.generated_document_id)
    assert failed.generation_status == "failed"


def test_an_unpublished_template_fails_the_delivery(world: World) -> None:
    connector = world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.template.status = "archived"
    world.db.commit()
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and "n’est plus publié" in delivery.error
    assert not world.sent and connector.last_delivery_error == delivery.error


def test_a_newer_published_version_of_the_template_is_sent(world: World) -> None:
    world.connector()
    world.template.status = "superseded"
    newer = world.published(world.org, "Fiche fournisseur", version=2)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    service.deliver(world.db, delivery)
    assert delivery.status == "delivered"
    assert world.body()["document"]["template"] == {
        "id": newer.id,
        "name": "Fiche fournisseur",
        "version": 2,
    }


def test_a_document_over_the_limit_is_not_sent(world: World, monkeypatch) -> None:
    monkeypatch.setattr(service, "MAX_DOCUMENT_BYTES", 1024)
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and "limite d’envoi" in delivery.error
    assert not world.sent and delivery.attempt_count == service.MAX_ATTEMPTS


def test_a_redirect_is_a_failure_and_is_not_followed(world: World) -> None:
    world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.answer = (302, "")
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and "redirection (302)" in delivery.error
    assert len(world.sent) == 1


def test_httpx_does_not_follow_redirects_by_default() -> None:
    import httpx

    assert httpx.Client().follow_redirects is False


def test_a_template_of_another_organization_is_never_sent(world: World) -> None:
    foreign = world.published(world.other, "Contrat confidentiel")
    world.connector(template_id=foreign.id)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and "n’existe plus" in delivery.error
    assert not world.sent and world.db.scalar(select(models.GeneratedDocument)) is None


def test_a_case_of_another_organization_is_never_sent(world: World) -> None:
    connector = world.connector()
    kind = world.case_type(world.other, "supplier")
    foreign = world.finished_case(world.other, kind, "SUP-2026-000900")
    world.db.commit()
    # An event of the other organization does not reach this connector...
    assert service.queue_event(world.db, foreign, "case.completed") == []
    # ...and a delivery row pointing at a foreign case is refused when it is sent.
    delivery = models.IntegrationDelivery(
        organization_id=world.org.id,
        connector_id=connector.id,
        case_id=foreign.id,
        event_type="case.completed",
        payload={"event": "case.completed", "data": {}},
    )
    world.db.add(delivery)
    world.db.commit()
    service.deliver(world.db, delivery)
    assert delivery.status == "failed" and not world.sent
    # A delivery filed under another organization than its connector is not sent either.
    stray = models.IntegrationDelivery(
        organization_id=world.other.id,
        connector_id=connector.id,
        case_id=foreign.id,
        event_type="case.completed",
        payload={"event": "case.completed", "data": {}},
    )
    world.db.add(stray)
    world.db.commit()
    service.deliver(world.db, stray)
    assert stray.status == "cancelled" and not world.sent


def test_a_connector_limited_to_a_case_type_ignores_the_others(world: World) -> None:
    other_kind = world.case_type(world.org, "invoice")
    world.connector(case_type_family=other_kind.family_id)
    assert service.queue_event(world.db, world.case, "case.completed") == []
    # A new version of the same type still matches: the family is compared.
    world.connector(name="Fournisseurs", case_type_family=world.kind.family_id)
    version = models.CaseType(
        organization_id=world.org.id, family_id=world.kind.family_id, name="supplier", version=2
    )
    world.db.add(version)
    world.db.flush()
    world.case.case_type_id = version.id
    queued = service.queue_event(world.db, world.case, "case.completed")
    assert len(queued) == 1


def test_queue_event_survives_a_connector_that_cannot_be_queued(world: World, monkeypatch) -> None:
    broken = world.connector(name="Cassé", payload_kind="case", template_id=None)
    world.connector(name="Sain", payload_kind="case", template_id=None)
    real = service.case_payload
    calls = {"count": 0}

    def flaky(db, case, mapping=None):
        calls["count"] += 1
        if calls["count"] == 1:
            raise RuntimeError("boom")
        return real(db, case, mapping)

    monkeypatch.setattr(service, "case_payload", flaky)
    queued = service.queue_event(world.db, world.case, "case.completed")
    assert len(queued) == 1 and broken.id in {
        item.id for item in world.db.scalars(select(models.IntegrationConnector)).all()
    }
    world.db.commit()


def test_api_creates_tests_and_explains_a_document_connector(world: World) -> None:
    client = world.client()
    options = client.get("/api/v1/integrations/options").json()
    assert [item["name"] for item in options["templates"]] == ["Fiche fournisseur"]
    assert [item["name"] for item in options["case_types"]] == ["supplier"]

    base = {
        "name": "GED documents",
        "endpoint_url": "https://ged.example.com/hook",
        "event_types": ["case.completed"],
        "enabled": True,
    }
    missing = client.post(
        "/api/v1/integrations/connectors", json={**base, "payload_kind": "document"}
    )
    assert missing.status_code == 422
    short = client.post("/api/v1/integrations/connectors", json={**base, "secret": "court"})
    assert short.status_code == 422
    created = client.post(
        "/api/v1/integrations/connectors",
        json={
            **base,
            "payload_kind": "document",
            "template_id": world.template.id,
            "case_type_id": world.kind.id,
            "secret": SECRET,
        },
    )
    assert created.status_code == 200, created.text
    connector = created.json()
    assert connector["payload_kind"] == "document" and connector["has_secret"] is True
    assert connector["template"]["name"] == "Fiche fournisseur" and connector["template"]["available"]
    assert connector["case_type"]["name"] == "supplier"
    # The secret never comes back, in any form.
    assert SECRET not in created.text and "encrypted_secret" not in created.text

    example = client.get(f"/api/v1/integrations/connectors/{connector['id']}/example")
    assert example.status_code == 200 and SECRET not in example.text
    assert example.json()["body"]["document"]["encoding"] == "base64"
    assert "x-mailpilot-signature" in example.json()["headers"]
    assert not world.sent

    world.answer = (202, "reçu " + "x" * 1000)
    test = client.post(f"/api/v1/integrations/connectors/{connector['id']}/test").json()
    assert test["status"] == "delivered" and test["response_status"] == 202
    assert test["response_excerpt"].startswith("reçu") and len(test["response_excerpt"]) == 300
    body = world.body()
    assert body["test"] is True and body["event"] == "integration.test"
    assert world.sent[-1]["headers"]["x-mailpilot-event"] == "integration.test"
    sample = Document(BytesIO(base64.b64decode(body["document"]["content"])))
    assert "Exemple (company_name)" in sample.paragraphs[0].text
    # A test never writes a document on a real case.
    assert world.db.scalar(select(models.GeneratedDocument)) is None

    deliveries = client.get(f"/api/v1/integrations/connectors/{connector['id']}/deliveries").json()
    assert deliveries[0]["is_test"] is True and deliveries[0]["can_retry"] is False
    assert deliveries[0]["document_filename"] == "TEST-Fiche fournisseur.docx"

    events = [
        item.event_type
        for item in world.factory().scalars(
            select(models.AuditEvent).order_by(models.AuditEvent.created_at)
        )
    ]
    assert "integration_connector_created" in events and "integration_connector_tested" in events
    audited = json.dumps(
        [
            [item.previous_value, item.new_value]
            for item in world.factory().scalars(select(models.AuditEvent))
        ]
    )
    assert SECRET not in audited


def test_api_updates_retries_and_deletes(world: World) -> None:
    connector = world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.answer = (500, "down")
    service.deliver(world.db, delivery)
    world.db.commit()
    client = world.client()

    listed = client.get(f"/api/v1/integrations/connectors/{connector.id}/deliveries").json()
    assert listed[0]["can_retry"] is True and listed[0]["case_reference"] == "SUP-2026-000001"
    world.answer = (200, "ok")
    retried = client.post(f"/api/v1/integrations/deliveries/{delivery.id}/retry")
    assert retried.status_code == 200 and retried.json()["status"] == "delivered"
    again = client.post(f"/api/v1/integrations/deliveries/{delivery.id}/retry")
    assert again.status_code == 409

    updated = client.patch(
        f"/api/v1/integrations/connectors/{connector.id}",
        json={
            "name": "GED v2",
            "payload_kind": "document",
            "template_id": world.template.id,
            "event_types": ["case.completed", "case.approved"],
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == "GED v2" and updated.json()["payload_kind"] == "document"
    assert updated.json()["has_secret"] is True and updated.json()["status"] == "enabled"
    refused = client.patch(
        f"/api/v1/integrations/connectors/{connector.id}",
        json={"endpoint_url": "http://169.254.169.254/latest"},
    )
    assert refused.status_code == 422
    unsigned = client.patch(
        f"/api/v1/integrations/connectors/{connector.id}", json={"remove_secret": True}
    )
    assert unsigned.json()["has_secret"] is False

    assert client.delete(f"/api/v1/integrations/connectors/{connector.id}").status_code == 204
    with world.factory() as db:
        assert db.get(models.IntegrationConnector, connector.id) is None
        assert db.scalar(select(models.IntegrationDelivery)) is None
        events = {item.event_type for item in db.scalars(select(models.AuditEvent))}
    assert {
        "integration_delivery_retried",
        "integration_connector_updated",
        "integration_connector_deleted",
    } <= events


def test_api_is_admin_only_and_tenant_scoped(world: World) -> None:
    connector = world.connector()
    foreign_template = world.published(world.other, "Contrat confidentiel")
    foreign_kind = world.case_type(world.other, "supplier")
    stranger = world.user(world.other, "admin")
    operator = world.user(world.org, "operator")
    world.db.commit()
    base = {
        "name": "GED",
        "endpoint_url": "https://ged.example.com/hook",
        "event_types": ["case.completed"],
    }

    client = world.client()
    assert (
        client.post(
            "/api/v1/integrations/connectors",
            json={**base, "payload_kind": "document", "template_id": foreign_template.id},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/integrations/connectors", json={**base, "case_type_id": foreign_kind.id}
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/v1/integrations/connectors/{connector.id}",
            json={"template_id": foreign_template.id},
        ).status_code
        == 403
    )
    # Without the CSRF header a write is refused before reaching the endpoint.
    bare = TestClient(app)
    assert bare.post(f"/api/v1/integrations/connectors/{connector.id}/test").status_code == 403

    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()
    for user in (stranger, operator):
        client = world.client(user)
        paths = [
            ("get", f"/api/v1/integrations/connectors/{connector.id}/deliveries"),
            ("get", f"/api/v1/integrations/connectors/{connector.id}/example"),
            ("post", f"/api/v1/integrations/connectors/{connector.id}/test"),
            ("post", f"/api/v1/integrations/deliveries/{delivery.id}/retry"),
            ("delete", f"/api/v1/integrations/connectors/{connector.id}"),
        ]
        for method, path in paths:
            assert getattr(client, method)(path).status_code == 403, (user.email, path)
        assert (
            client.patch(
                f"/api/v1/integrations/connectors/{connector.id}", json={"enabled": False}
            ).status_code
            == 403
        )
    assert world.client(operator).get("/api/v1/integrations/options").status_code == 403
    assert world.client(stranger).get("/api/v1/integrations/connectors").json() == []
    assert not world.sent


def test_the_http_call_never_follows_a_redirect_and_bounds_the_answer() -> None:
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    seen: list[str] = []
    bodies: list[bytes] = []

    class Receiver(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            seen.append(self.path)
            assert self.headers.get("transfer-encoding") is None
            bodies.append(self.rfile.read(int(self.headers.get("content-length", 0))))
            if self.path == "/moved":
                self.send_response(307)
                self.send_header("location", "/internal")
                self.send_header("content-length", "0")
                self.end_headers()
                return
            answer = b"a" * (service.MAX_RESPONSE_BYTES * 4)
            self.send_response(200)
            self.send_header("content-length", str(len(answer)))
            self.end_headers()
            self.wfile.write(answer)

        def log_message(self, *args) -> None:
            return None

    server = HTTPServer(("127.0.0.1", 0), Receiver)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        status, text = service._post(f"{base}/moved", b"{}", {"content-type": "application/json"})
        assert status == 307 and seen == ["/moved"]
        # A body sent in several pieces arrives whole, with its length announced.
        large = b"x" * (service.UPLOAD_CHUNK_BYTES * 2 + 7)
        status, text = service._post(f"{base}/big", large, {"content-type": "application/json"})
        assert status == 200 and len(text) == service.MAX_RESPONSE_BYTES
        assert bodies == [b"{}", large]
    finally:
        server.shutdown()
        server.server_close()


def age(world: World, delivery: models.IntegrationDelivery, minutes: int) -> None:
    """Pretend the delivery was last touched ``minutes`` ago."""
    world.db.execute(
        update(models.IntegrationDelivery)
        .where(models.IntegrationDelivery.id == delivery.id)
        .values(updated_at=utcnow() - timedelta(minutes=minutes))
    )
    world.db.commit()
    world.db.refresh(delivery)


def test_two_callers_holding_the_same_delivery_send_it_once(world: World, monkeypatch) -> None:
    world.connector()
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()
    # The task queued with the event and the periodic task both loaded the row.
    other = world.factory()
    twin = other.get(models.IntegrationDelivery, delivery.id)
    during: list[str] = []

    def post(url: str, body: bytes, headers: dict[str, str]) -> tuple[int, str]:
        world.sent.append({"url": url, "body": body, "headers": headers})
        # While the first caller is sending, the second one tries too.
        during.append(service.deliver(other, twin).status)
        return 200, "ok"

    monkeypatch.setattr(service, "_post", post)
    try:
        service.deliver(world.db, delivery)
        assert during == ["sending"]
        # ...and once more after the first one is done.
        assert service.deliver(other, twin).status == "delivered"
    finally:
        other.close()
    assert len(world.sent) == 1
    assert delivery.status == "delivered" and delivery.attempt_count == 1
    assert len(world.db.scalars(select(models.GeneratedDocument)).all()) == 1


def test_only_one_of_two_claims_wins(world: World) -> None:
    world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()
    with world.factory() as other:
        twin = other.get(models.IntegrationDelivery, delivery.id)
        assert [service.claim(world.db, delivery), service.claim(other, twin)] == [True, False]
        assert twin.status == "sending" and twin.attempt_count == 1
        # A manual retry cannot take a delivery that is being sent either.
        assert service.claim(other, twin, manual=True) is False


def test_a_delivery_left_sending_by_a_dead_worker_is_sent_after_the_delay(world: World) -> None:
    from app import workers

    world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()
    # The worker claimed the delivery, then died: no outcome was ever written.
    assert service.claim(world.db, delivery) is True
    age(world, delivery, service.STALE_SENDING_MINUTES - 1)
    workers.deliver_pending_integration_events()
    world.db.refresh(delivery)
    # Too recent: it may still be on its way, nobody touches it.
    assert delivery.status == "sending" and not world.sent

    age(world, delivery, service.STALE_SENDING_MINUTES + 1)
    workers.deliver_pending_integration_events()
    world.db.refresh(delivery)
    assert delivery.status == "delivered" and len(world.sent) == 1
    assert delivery.attempt_count == 2


def test_a_dead_delivery_out_of_attempts_fails_and_can_be_retried_by_hand(world: World) -> None:
    from app import workers

    connector = world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    delivery.attempt_count = service.MAX_ATTEMPTS - 1
    world.db.commit()
    assert service.claim(world.db, delivery) is True
    age(world, delivery, service.STALE_SENDING_MINUTES + 1)
    workers.deliver_pending_integration_events()
    world.db.refresh(delivery)
    assert delivery.status == "failed" and delivery.error == service.INTERRUPTED
    assert delivery.attempt_count == service.MAX_ATTEMPTS and not world.sent
    # No automatic attempt is left...
    workers.deliver_pending_integration_events()
    assert not world.sent

    # ...the administrator still can.
    client = world.client()
    listed = client.get(f"/api/v1/integrations/connectors/{connector.id}/deliveries").json()
    assert listed[0]["can_retry"] is True
    retried = client.post(f"/api/v1/integrations/deliveries/{delivery.id}/retry")
    assert retried.status_code == 200 and retried.json()["status"] == "delivered"
    assert retried.json()["attempt_count"] == service.MAX_ATTEMPTS + 1 and len(world.sent) == 1


def test_a_failed_delivery_is_retried_by_the_periodic_task_then_left_alone(world: World) -> None:
    from app import workers

    world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()
    world.answer = (503, "busy")
    for expected in (1, 2, 3, 3):
        workers.deliver_pending_integration_events()
        world.db.refresh(delivery)
        assert delivery.status == "failed" and delivery.attempt_count == expected
    assert len(world.sent) == service.MAX_ATTEMPTS
    # The task queued with the event arrives late: it does not go past the limit either.
    workers.deliver_integration_event(delivery.id)
    assert len(world.sent) == service.MAX_ATTEMPTS


def test_a_manual_retry_does_not_send_what_is_already_being_sent(world: World) -> None:
    world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.answer = (500, "down")
    service.deliver(world.db, delivery)
    assert delivery.status == "failed"
    # The periodic task takes the failed delivery just before the administrator clicks.
    assert service.claim(world.db, delivery) is True
    refused = world.client().post(f"/api/v1/integrations/deliveries/{delivery.id}/retry")
    assert refused.status_code == 409 and len(world.sent) == 1


def test_an_unexpected_error_still_leaves_a_final_status(world: World, monkeypatch) -> None:
    connector = world.connector(payload_kind="case", template_id=None)
    delivery = service.queue_event(world.db, world.case, "case.completed")[0]
    world.db.commit()

    def broken(url: str) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(service, "check_destination", broken)
    service.deliver(world.db, delivery)
    with world.factory() as db:
        stored = db.get(models.IntegrationDelivery, delivery.id)
        assert stored.status == "failed" and "RuntimeError" in stored.error
        assert stored.attempt_count == 1
        assert db.get(models.IntegrationConnector, connector.id).last_delivery_error == stored.error


def test_a_case_processed_again_does_not_pile_deliveries_up(world: World) -> None:
    world.connector(payload_kind="case", template_id=None)
    first = service.queue_event(world.db, world.case, "case.completed")
    world.db.commit()
    assert len(first) == 1
    # A second run while the first delivery waits: no new row, the waiting one is updated.
    world.case.title = "ACME (pièces complétées)"
    assert service.queue_event(world.db, world.case, "case.completed") == []
    world.db.commit()
    world.db.refresh(first[0])
    assert first[0].payload["data"]["case"]["title"] == "ACME (pièces complétées)"
    # A run while it is being sent: no new row either, and the one on its way is not touched.
    assert service.claim(world.db, first[0]) is True
    world.case.title = "ACME (troisième passage)"
    assert service.queue_event(world.db, world.case, "case.completed") == []
    world.db.commit()
    world.db.refresh(first[0])
    assert first[0].payload["data"]["case"]["title"] == "ACME (pièces complétées)"
    rows = world.db.scalars(select(models.IntegrationDelivery)).all()
    assert len(rows) == 1

    # Once it is sent, a later run sends again: the case changed.
    service.send_claimed(world.db, first[0])
    assert first[0].status == "delivered"
    again = service.queue_event(world.db, world.case, "case.completed")
    assert len(again) == 1 and again[0].id != first[0].id
    service.deliver(world.db, again[0])
    assert len(world.sent) == 2
    assert world.body()["data"]["case"]["title"] == "ACME (troisième passage)"


def test_another_event_or_connector_is_not_held_back_by_a_waiting_delivery(world: World) -> None:
    world.connector(
        payload_kind="case", template_id=None, event_types=["case.completed", "case.approved"]
    )
    assert len(service.queue_event(world.db, world.case, "case.completed")) == 1
    assert len(service.queue_event(world.db, world.case, "case.approved")) == 1
    world.connector(name="CRM", payload_kind="case", template_id=None)
    queued = service.queue_event(world.db, world.case, "case.completed")
    assert len(queued) == 1
    other_case = world.finished_case(world.org, world.kind, "SUP-2026-000002")
    assert len(service.queue_event(world.db, other_case, "case.completed")) == 2


def test_patch_audits_what_really_changed(world: World) -> None:
    connector = world.connector(payload_kind="case", template_id=None)
    client = world.client()
    path = f"/api/v1/integrations/connectors/{connector.id}"

    def audited() -> list[str]:
        with world.factory() as db:
            return [
                item.message
                for item in db.scalars(
                    select(models.AuditEvent)
                    .where(models.AuditEvent.event_type == "integration_connector_updated")
                    .order_by(models.AuditEvent.created_at)
                )
            ]

    # Nothing changes: a null, the current value, an empty body. No audit event.
    for body in ({"enabled": None}, {"enabled": True}, {"name": "GED"}, {}):
        answer = client.patch(path, json=body)
        assert answer.status_code == 200 and answer.json()["status"] == "enabled", body
    assert audited() == []

    assert client.patch(path, json={"enabled": False}).json()["status"] == "disabled"
    assert client.patch(path, json={"enabled": True}).json()["status"] == "enabled"
    assert client.patch(path, json={"enabled": None, "name": "GED v2"}).status_code == 200
    # A new secret is a change even though the snapshot (signed: yes) stays the same.
    assert client.patch(path, json={"secret": "another-secret-of-32-characters!"}).status_code == 200
    assert audited() == [
        "Connecteur « GED » désactivé",
        "Connecteur « GED » activé",
        "Connecteur « GED v2 » modifié",
        "Connecteur « GED v2 » modifié",
    ]
