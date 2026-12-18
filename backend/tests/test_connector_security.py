import hashlib
import hmac

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models
from app.database import Base, settings
from app.integrations import service
from app.integrations.security import DestinationRefused, check_destination

PUBLIC = ["93.184.216.34"]


def refused(url: str, addresses: list[str] | None = None, allow_private: bool = False) -> str:
    with pytest.raises(DestinationRefused) as caught:
        check_destination(url, lambda host: addresses or PUBLIC, allow_private)
    return str(caught.value)


def test_public_addresses_are_accepted() -> None:
    check_destination("https://erp.example.com/hook", lambda host: PUBLIC, False)
    check_destination("http://93.184.216.34:8080/hook", lambda host: [], False)
    # A name that does not resolve is let through: the delivery fails by itself.
    check_destination("https://unknown.example.com/hook", lambda host: [], False)


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost/hook",
        "http://127.0.0.1:8000/api/v1/users",
        "http://[::1]/hook",
        "http://0.0.0.0/hook",
        "http://postgres:5432/",
        "http://MinIO:9000/",
        "http://169.254.169.254/latest/meta-data",
        "http://[::ffff:169.254.169.254]/",
        "ftp://erp.example.com/hook",
        "file:///etc/passwd",
    ],
)
def test_internal_and_metadata_addresses_are_always_refused(url: str) -> None:
    refused(url, allow_private=True)


def test_a_public_name_pointing_inside_is_refused() -> None:
    assert "métadonnées" in refused("https://erp.example.com/", ["169.254.169.254"], True)
    assert "lui-même" in refused("https://erp.example.com/", ["93.184.216.34", "127.0.0.1"], True)


def test_private_networks_need_the_operator_opt_in() -> None:
    assert "CONNECTOR_ALLOW_PRIVATE_NETWORKS" in refused("http://10.0.0.12/erp")
    refused("https://erp.intranet.example/", ["192.168.1.20"])
    check_destination("http://10.0.0.12/erp", lambda host: [], True)
    check_destination("https://erp.intranet.example/", lambda host: ["192.168.1.20"], True)


def _delivery(db: Session, url: str, secret: str | None = None) -> models.IntegrationDelivery:
    organization = models.Organization(name="Org", slug="org")
    db.add(organization)
    db.flush()
    connector = models.IntegrationConnector(
        organization_id=organization.id,
        name="ERP",
        endpoint_url=url,
        event_types=["case.completed"],
        status="enabled",
        encrypted_secret=service.cipher().encrypt(secret.encode()).decode() if secret else None,
    )
    db.add(connector)
    db.flush()
    delivery = models.IntegrationDelivery(
        organization_id=organization.id,
        connector_id=connector.id,
        event_type="case.completed",
        payload={"event": "case.completed", "data": {"a": 1}},
    )
    db.add(delivery)
    db.flush()
    return delivery


@pytest.fixture
def db(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def test_a_delivery_to_a_refused_address_is_cancelled_without_any_request(db, monkeypatch) -> None:
    def post(*args, **kwargs):
        raise AssertionError("no request may leave")

    monkeypatch.setattr(service.httpx, "post", post)
    delivery = service.deliver(db, _delivery(db, "http://169.254.169.254/latest"))
    assert delivery.status == "cancelled" and "refusée" in delivery.error


def test_signature_covers_the_timestamp_and_the_body(db, monkeypatch) -> None:
    sent: dict = {}

    class Accepted:
        status_code = 200
        text = "ok"

        def raise_for_status(self) -> None:
            return None

    def post(url, content, headers, timeout):
        sent.update(content=content, headers=headers)
        return Accepted()

    monkeypatch.setattr(service.httpx, "post", post)
    monkeypatch.setattr("app.integrations.security.resolve", lambda host: PUBLIC)
    monkeypatch.setattr(service.time, "time", lambda: 1_800_000_000)
    delivery = service.deliver(db, _delivery(db, "https://erp.example.com/hook", "s3cret"))
    assert delivery.status == "delivered"
    assert sent["headers"]["x-mailpilot-timestamp"] == "1800000000"
    expected = hmac.new(b"s3cret", b"1800000000." + sent["content"], hashlib.sha256).hexdigest()
    assert sent["headers"]["x-mailpilot-signature"] == f"sha256={expected}"
    # The body alone no longer validates: a replay with a fresh timestamp is detectable.
    body_only = hmac.new(b"s3cret", sent["content"], hashlib.sha256).hexdigest()
    assert body_only != expected
