import hashlib
import hmac
import json
import time
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..database import utcnow
from ..security import cipher
from .security import DestinationRefused, check_destination


def _values(db: Session, case: models.Case) -> dict[str, Any]:
    rows = db.execute(
        select(models.FieldDefinition, models.ExtractedFieldValue)
        .join(models.ExtractedFieldValue, models.ExtractedFieldValue.field_definition_id == models.FieldDefinition.id)
        .where(models.ExtractedFieldValue.case_id == case.id)
    ).all()
    return {
        field.key: {
            "value": value.display_value,
            "normalized_value": value.normalized_value,
            "status": value.status,
            "confidence": value.confidence,
            "source": {
                "type": value.source_type, "email_id": value.source_email_id,
                "attachment_id": value.source_attachment_id, "page": value.source_page,
                "excerpt": value.source_excerpt,
            },
        }
        for field, value in rows
    }


def apply_mapping(values: dict[str, Any], mapping: dict[str, str]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for target, source in mapping.items():
        value = values.get(source, {}).get("value")
        cursor = result
        chunks = target.split(".")
        for key in chunks[:-1]: cursor = cursor.setdefault(key, {})
        cursor[chunks[-1]] = value
    return result


def case_payload(db: Session, case: models.Case, mapping: models.IntegrationMapping | None = None) -> dict[str, Any]:
    values = _values(db, case)
    payload = {
        "schema_version": "1.0", "exported_at": datetime.now(UTC).isoformat(),
        "case": {"id": case.id, "reference": case.external_reference, "title": case.title,
                 "status": case.status, "risk_level": case.risk_level,
                 "completeness_score": case.completeness_score, "received_at": case.received_at.isoformat()},
        "values": values,
    }
    if mapping:
        payload["mapping"] = {"id": mapping.id, "name": mapping.name, "version": mapping.version, "target_system": mapping.target_system}
        payload["target"] = apply_mapping(values, mapping.field_mapping or {})
    return payload


def queue_event(db: Session, case: models.Case, event_type: str) -> list[models.IntegrationDelivery]:
    connectors = db.scalars(select(models.IntegrationConnector).where(
        models.IntegrationConnector.organization_id == case.organization_id,
        models.IntegrationConnector.status == "enabled",
    )).all()
    queued: list[models.IntegrationDelivery] = []
    for connector in connectors:
        if event_type not in (connector.event_types or []):
            continue
        mapping = db.get(models.IntegrationMapping, connector.mapping_id) if connector.mapping_id else None
        if mapping and mapping.status != "published":
            continue
        delivery = models.IntegrationDelivery(organization_id=case.organization_id, connector_id=connector.id,
            case_id=case.id, event_type=event_type, payload={"event": event_type, "data": case_payload(db, case, mapping)})
        db.add(delivery); queued.append(delivery)
    db.flush()
    return queued


def deliver(db: Session, delivery: models.IntegrationDelivery) -> models.IntegrationDelivery:
    connector = db.get(models.IntegrationConnector, delivery.connector_id)
    if not connector or connector.status != "enabled":
        delivery.status = "cancelled"; delivery.error = "Connecteur désactivé ou introuvable"; return delivery
    body = json.dumps(delivery.payload, ensure_ascii=False, separators=(",", ":")).encode()
    headers = {"content-type": "application/json", "user-agent": "MailPilot/1.0", "x-mailpilot-event": delivery.event_type, "x-mailpilot-delivery": delivery.id}
    if connector.encrypted_secret:
        # The timestamp is signed with the body: a receiver that refuses old timestamps
        # cannot be replayed a captured delivery.
        timestamp = str(int(time.time()))
        secret = cipher().decrypt(connector.encrypted_secret.encode())
        headers["x-mailpilot-timestamp"] = timestamp
        headers["x-mailpilot-signature"] = "sha256=" + hmac.new(
            secret, timestamp.encode() + b"." + body, hashlib.sha256
        ).hexdigest()
    delivery.attempt_count += 1
    try:
        check_destination(connector.endpoint_url)
    except DestinationRefused as exc:
        # Retrying cannot help: the address itself is refused.
        delivery.status = "cancelled"; delivery.error = str(exc); connector.last_delivery_error = delivery.error
        return delivery
    try:
        response = httpx.post(connector.endpoint_url, content=body, headers=headers, timeout=10)
        delivery.response_status = response.status_code; delivery.response_body = response.text[:2000]
        response.raise_for_status(); delivery.status = "delivered"; delivery.delivered_at = utcnow()
        connector.last_delivery_at = delivery.delivered_at; connector.last_delivery_error = None
    except Exception as exc:
        delivery.status = "failed"; delivery.error = str(exc)[:2000]; connector.last_delivery_error = delivery.error
    return delivery
