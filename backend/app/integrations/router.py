import csv
from io import BytesIO, StringIO
from uuid import uuid4

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from openpyxl import Workbook
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require, error, tenant_item
from ..case_search import CaseFilters, case_query
from ..database import get_db, utcnow
from ..services import audit
from .responses import (
    CaseExportOut,
    CasePayloadOut,
    ConnectorExampleOut,
    ConnectorOptionsOut,
    ConnectorOut,
    DeliveryOut,
    DeliveryResultOut,
    MappingOut,
)
from .security import DestinationRefused, check_destination
from .service import (
    CONTENT_TYPES,
    MAX_DOCUMENT_BYTES,
    PAYLOAD_KINDS,
    TEST_EVENT,
    DeliveryError,
    case_payload,
    claim,
    deliver,
    published_template,
    sample_payload,
    send_claimed,
)

router = APIRouter(tags=["integrations"])

EVENTS = {"case.completed", "case.approved", "case.rejected", "case.exception", "case.incomplete"}
CONNECTOR_TYPES = {"generic_http", "erp", "crm", "ged"}
MIN_SECRET_LENGTH = 16

class MappingIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    target_system: str = Field(min_length=2, max_length=60)
    field_mapping: dict[str, str] = Field(default_factory=dict)
    case_type_id: str | None = None

class ConnectorIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    connector_type: str = "generic_http"
    endpoint_url: HttpUrl
    event_types: list[str] = Field(min_length=1)
    mapping_id: str | None = None
    secret: str | None = Field(default=None, max_length=1000)
    enabled: bool = False
    payload_kind: str = "case"
    template_id: str | None = None
    case_type_id: str | None = None


class ConnectorUpdate(BaseModel):
    """Every field is optional: only what is sent changes."""

    name: str | None = Field(default=None, min_length=2, max_length=200)
    endpoint_url: HttpUrl | None = None
    event_types: list[str] | None = Field(default=None, min_length=1)
    enabled: bool | None = None
    payload_kind: str | None = None
    template_id: str | None = None
    case_type_id: str | None = None
    # A new secret replaces the current one; ``remove_secret`` stops signing.
    secret: str | None = Field(default=None, max_length=1000)
    remove_secret: bool = False


def serialize_mapping(item: models.IntegrationMapping) -> dict:
    return {"id": item.id, "family_id": item.family_id, "previous_version_id": item.previous_version_id,
            "name": item.name, "target_system": item.target_system, "case_type_id": item.case_type_id,
            "field_mapping": item.field_mapping, "version": item.version, "status": item.status,
            "published_at": item.published_at, "created_at": item.created_at, "updated_at": item.updated_at}

def serialize_connector(db: Session, item: models.IntegrationConnector) -> dict:
    """Never the secret, only whether one is set."""
    template = None
    if item.payload_kind == "document":
        try:
            current = published_template(db, item)
            template = {"id": current.id, "name": current.name, "version": current.version,
                        "file_type": current.file_type, "available": True, "problem": None}
        except DeliveryError as exc:
            chosen = db.get(models.DocumentTemplate, item.template_id) if item.template_id else None
            mine = chosen if chosen and chosen.organization_id == item.organization_id else None
            template = {"id": item.template_id, "name": mine.name if mine else None, "version": mine.version if mine else None,
                        "file_type": mine.file_type if mine else None, "available": False, "problem": str(exc)}
    case_type = None
    if item.case_type_family:
        name = db.scalar(select(models.CaseType.name).where(
            models.CaseType.organization_id == item.organization_id,
            or_(models.CaseType.family_id == item.case_type_family, models.CaseType.id == item.case_type_family),
        ).order_by(models.CaseType.is_active.desc(), models.CaseType.version.desc()))
        case_type = {"family": item.case_type_family, "name": name}
    return {"id": item.id, "name": item.name, "connector_type": item.connector_type, "endpoint_url": item.endpoint_url,
            "event_types": item.event_types, "mapping_id": item.mapping_id, "status": item.status,
            "payload_kind": item.payload_kind or "case", "template": template, "case_type": case_type,
            "has_secret": bool(item.encrypted_secret), "last_delivery_at": item.last_delivery_at,
            "last_delivery_error": item.last_delivery_error, "created_at": item.created_at, "updated_at": item.updated_at}


def serialize_delivery(row: models.IntegrationDelivery) -> dict:
    document = (row.payload or {}).get("document") or {}
    return {"id": row.id, "event_type": row.event_type, "case_id": row.case_id,
            "case_reference": (((row.payload or {}).get("data") or {}).get("case") or {}).get("reference"),
            "status": row.status, "attempt_count": row.attempt_count, "response_status": row.response_status,
            "response_excerpt": (row.response_body or "")[:300] or None, "error": row.error,
            "document_filename": document.get("filename"), "is_test": row.event_type == TEST_EVENT,
            "can_retry": row.event_type != TEST_EVENT and row.status in {"failed", "cancelled"},
            "created_at": row.created_at, "delivered_at": row.delivered_at}


def connector_snapshot(item: models.IntegrationConnector) -> dict:
    """What the audit trail keeps of a connector: never the secret."""
    return {"name": item.name, "endpoint_url": item.endpoint_url, "event_types": list(item.event_types or []),
            "status": item.status, "payload_kind": item.payload_kind, "template_id": item.template_id,
            "case_type_family": item.case_type_family, "signed": bool(item.encrypted_secret)}


def checked_url(url: HttpUrl) -> str:
    try:
        check_destination(str(url))
    except DestinationRefused as exc:
        error("connector_destination_refused", str(exc), 422)
    return str(url)


def checked_events(event_types: list[str]) -> list[str]:
    if set(event_types) - EVENTS: error("event_type_invalid", "Événement d’intégration invalide", 422)
    return list(dict.fromkeys(event_types))


def checked_template(db: Session, user: models.User, payload_kind: str, template_id: str | None) -> str | None:
    """The template of a "document" connector: published, and of the caller's organization."""
    if payload_kind not in PAYLOAD_KINDS: error("payload_kind_invalid", "Contenu d’envoi invalide", 422)
    if payload_kind != "document": return None
    if not template_id: error("template_required", "Choisissez le modèle de document à envoyer", 422)
    template = tenant_item(db, models.DocumentTemplate, template_id, user)
    if template.status != "published": error("template_not_published", "Publiez le modèle avant de l’utiliser dans un connecteur", 409)
    return template.id


def checked_family(db: Session, user: models.User, case_type_id: str | None) -> str | None:
    if not case_type_id: return None
    kind = tenant_item(db, models.CaseType, case_type_id, user)
    return kind.family_id or kind.id


def encrypted(secret: str) -> str:
    if len(secret) < MIN_SECRET_LENGTH:
        error("connector_secret_too_short", f"Le secret de signature doit compter au moins {MIN_SECRET_LENGTH} caractères", 422)
    from ..security import cipher
    return cipher().encrypt(secret.encode()).decode()


@router.get("/api/v1/integrations/mappings", response_model=list[MappingOut])
def list_mappings(user: models.User = Depends(require("cases.export")), db: Session = Depends(get_db)):
    return [serialize_mapping(item) for item in db.scalars(select(models.IntegrationMapping).where(models.IntegrationMapping.organization_id == user.organization_id).order_by(models.IntegrationMapping.created_at.desc())).all()]

@router.post("/api/v1/integrations/mappings", response_model=MappingOut)
def create_mapping(body: MappingIn, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    if body.case_type_id: tenant_item(db, models.CaseType, body.case_type_id, user)
    family_id = str(uuid4())
    item = models.IntegrationMapping(organization_id=user.organization_id, family_id=family_id, name=body.name,
        target_system=body.target_system, field_mapping=body.field_mapping, case_type_id=body.case_type_id)
    db.add(item); db.flush()
    audit(db, user.organization_id, "integration_mapping_created", "integration_mapping", item.id, "Mapping d’intégration créé", user_id=user.id); db.commit()
    return serialize_mapping(item)

@router.post("/api/v1/integrations/mappings/{mapping_id}/versions", response_model=MappingOut)
def version_mapping(mapping_id: str, body: MappingIn, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    source = tenant_item(db, models.IntegrationMapping, mapping_id, user)
    version = (db.scalar(select(func.max(models.IntegrationMapping.version)).where(models.IntegrationMapping.family_id == source.family_id)) or 0) + 1
    item = models.IntegrationMapping(organization_id=user.organization_id, family_id=source.family_id, previous_version_id=source.id,
        name=body.name, target_system=body.target_system, field_mapping=body.field_mapping, case_type_id=body.case_type_id, version=version)
    db.add(item); db.commit(); return serialize_mapping(item)

@router.post("/api/v1/integrations/mappings/{mapping_id}/publish", response_model=MappingOut)
def publish_mapping(mapping_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationMapping, mapping_id, user)
    if not item.field_mapping: error("mapping_empty", "Ajoutez au moins un champ au mapping", 409)
    db.query(models.IntegrationMapping).filter(models.IntegrationMapping.family_id == item.family_id, models.IntegrationMapping.id != item.id, models.IntegrationMapping.status == "published").update({"status": "archived"})
    item.status = "published"; item.published_at = utcnow(); db.commit(); return serialize_mapping(item)

@router.get("/api/v1/integrations/options", response_model=ConnectorOptionsOut)
def connector_options(user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    """What the creation form offers: published templates and current case types."""
    templates = db.scalars(select(models.DocumentTemplate).where(
        models.DocumentTemplate.organization_id == user.organization_id,
        models.DocumentTemplate.status == "published").order_by(models.DocumentTemplate.name)).all()
    kinds = db.scalars(select(models.CaseType).where(
        models.CaseType.organization_id == user.organization_id,
        models.CaseType.is_active.is_(True)).order_by(models.CaseType.name)).all()
    return {"templates": [{"id": item.id, "name": item.name, "version": item.version, "file_type": item.file_type} for item in templates],
            "case_types": [{"id": item.id, "family": item.family_id or item.id, "name": item.name} for item in kinds],
            "max_document_bytes": MAX_DOCUMENT_BYTES}


@router.get("/api/v1/integrations/connectors", response_model=list[ConnectorOut])
def list_connectors(user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    return [serialize_connector(db, item) for item in db.scalars(select(models.IntegrationConnector).where(models.IntegrationConnector.organization_id == user.organization_id).order_by(models.IntegrationConnector.created_at.desc())).all()]


@router.post("/api/v1/integrations/connectors", response_model=ConnectorOut)
def create_connector(body: ConnectorIn, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    if body.connector_type not in CONNECTOR_TYPES: error("connector_type_invalid", "Type de connecteur invalide", 422)
    events = checked_events(body.event_types)
    endpoint_url = checked_url(body.endpoint_url)
    if body.mapping_id:
        mapping = tenant_item(db, models.IntegrationMapping, body.mapping_id, user)
        if mapping.status != "published": error("mapping_not_published", "Publiez le mapping avant de l’utiliser", 409)
    template_id = checked_template(db, user, body.payload_kind, body.template_id)
    family = checked_family(db, user, body.case_type_id)
    item = models.IntegrationConnector(organization_id=user.organization_id, name=body.name, connector_type=body.connector_type,
        endpoint_url=endpoint_url, event_types=events, mapping_id=body.mapping_id,
        encrypted_secret=encrypted(body.secret) if body.secret else None, status="enabled" if body.enabled else "disabled",
        payload_kind=body.payload_kind, template_id=template_id, case_type_family=family)
    db.add(item); db.flush()
    audit(db, user.organization_id, "integration_connector_created", "integration_connector", item.id,
          f"Connecteur « {item.name} » créé", user_id=user.id, after=connector_snapshot(item))
    db.commit(); return serialize_connector(db, item)


@router.patch("/api/v1/integrations/connectors/{connector_id}", response_model=ConnectorOut)
def update_connector(connector_id: str, body: ConnectorUpdate, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    sent = body.model_fields_set
    before = connector_snapshot(item)
    if body.name is not None: item.name = body.name
    if body.endpoint_url is not None: item.endpoint_url = checked_url(body.endpoint_url)
    if body.event_types is not None: item.event_types = checked_events(body.event_types)
    if "payload_kind" in sent or "template_id" in sent:
        kind = body.payload_kind or item.payload_kind
        item.template_id = checked_template(db, user, kind, body.template_id if "template_id" in sent else item.template_id)
        item.payload_kind = kind
    if "case_type_id" in sent: item.case_type_family = checked_family(db, user, body.case_type_id)
    if body.remove_secret: item.encrypted_secret = None
    if body.secret: item.encrypted_secret = encrypted(body.secret)
    if body.enabled is not None: item.status = "enabled" if body.enabled else "disabled"
    after = connector_snapshot(item)
    if before == after and not body.secret:
        # Nothing changed (a field sent as null, or with its current value): no audit event.
        db.commit(); return serialize_connector(db, item)
    # The message says what happened, read from the connector, never from the request.
    only_status = not body.secret and {key for key in after if before[key] != after[key]} == {"status"}
    message = (f"Connecteur « {item.name} » {'activé' if item.status == 'enabled' else 'désactivé'}" if only_status
               else f"Connecteur « {item.name} » modifié")
    if body.secret: after["secret_replaced"] = True
    audit(db, user.organization_id, "integration_connector_updated", "integration_connector", item.id,
          message, user_id=user.id, before=before, after=after)
    db.commit(); return serialize_connector(db, item)


@router.delete("/api/v1/integrations/connectors/{connector_id}", status_code=204)
def delete_connector(connector_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    """Remove a connector with its delivery history; the audit trail keeps what it was."""
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    before = connector_snapshot(item)
    removed = db.query(models.IntegrationDelivery).filter(models.IntegrationDelivery.connector_id == item.id).delete(synchronize_session=False)
    audit(db, user.organization_id, "integration_connector_deleted", "integration_connector", item.id,
          f"Connecteur « {item.name} » supprimé", user_id=user.id, before={**before, "deliveries": removed})
    db.delete(item); db.commit()
    return Response(status_code=204)


def delivery_result(delivery: models.IntegrationDelivery) -> dict:
    return {"id": delivery.id, "status": delivery.status, "response_status": delivery.response_status,
            "response_excerpt": (delivery.response_body or "")[:300] or None, "error": delivery.error}


@router.post("/api/v1/integrations/connectors/{connector_id}/test", response_model=DeliveryResultOut)
def test_connector(connector_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    """Send a fictitious case, flagged as a test, and answer with what the receiver said."""
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    delivery = models.IntegrationDelivery(organization_id=user.organization_id, connector_id=item.id, event_type=TEST_EVENT, payload=sample_payload(db, item))
    db.add(delivery); db.flush(); deliver(db, delivery, allow_disabled=True)
    audit(db, user.organization_id, "integration_connector_tested", "integration_connector", item.id,
          f"Envoi de test du connecteur « {item.name} »", user_id=user.id,
          after={"status": delivery.status, "response_status": delivery.response_status})
    db.commit(); return delivery_result(delivery)


@router.get("/api/v1/integrations/connectors/{connector_id}/example", response_model=ConnectorExampleOut)
def connector_example(connector_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    """What the receiver gets, without sending anything: headers and body of a delivery."""
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    body = sample_payload(db, item)
    body["event"] = (item.event_types or ["case.completed"])[0]; body["test"] = False
    if item.payload_kind == "document":
        chosen = db.get(models.DocumentTemplate, item.template_id) if item.template_id else None
        kind = chosen.file_type if chosen and chosen.organization_id == item.organization_id else "docx"
        name = chosen.name if chosen and chosen.organization_id == item.organization_id else "Modèle"
        body["document"] = {"filename": f"TEST-0000-000000-{name}.{kind}", "content_type": CONTENT_TYPES.get(kind, "application/octet-stream"),
                            "size": 48213, "sha256": "<empreinte SHA-256 du fichier, en hexadécimal>",
                            "template": {"id": item.template_id, "name": name, "version": chosen.version if chosen else 1},
                            "encoding": "base64", "content": "<contenu du fichier, encodé en base64>"}
    headers = {"content-type": "application/json", "user-agent": "MailPilot/1.0", "x-mailpilot-event": body["event"],
               "x-mailpilot-delivery": "<identifiant unique de l’envoi>"}
    if item.encrypted_secret:
        headers["x-mailpilot-timestamp"] = "<horodatage Unix, en secondes>"
        headers["x-mailpilot-signature"] = "sha256=<HMAC-SHA256(secret, horodatage + \".\" + corps brut)>"
    return {"headers": headers, "body": body, "signed": bool(item.encrypted_secret), "max_document_bytes": MAX_DOCUMENT_BYTES}


@router.get("/api/v1/integrations/connectors/{connector_id}/deliveries", response_model=list[DeliveryOut])
def list_deliveries(connector_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    rows = db.scalars(select(models.IntegrationDelivery).where(models.IntegrationDelivery.connector_id == item.id)
                      .order_by(models.IntegrationDelivery.created_at.desc()).limit(100)).all()
    return [serialize_delivery(row) for row in rows]


@router.post("/api/v1/integrations/deliveries/{delivery_id}/retry", response_model=DeliveryOut)
def retry_delivery(delivery_id: str, user: models.User = Depends(require("integrations.manage")), db: Session = Depends(get_db)):
    """Send again, now, a delivery that failed or was cancelled."""
    delivery = tenant_item(db, models.IntegrationDelivery, delivery_id, user)
    if delivery.event_type == TEST_EVENT or delivery.status not in {"failed", "cancelled"}:
        error("delivery_not_retryable", "Seul un envoi en échec peut être relancé", 409)
    connector = db.get(models.IntegrationConnector, delivery.connector_id)
    if not connector or connector.status != "enabled":
        error("connector_disabled", "Activez le connecteur avant de relancer l’envoi", 409)
    # Claimed before anything is sent: a second click, or the periodic task, cannot send it too.
    if not claim(db, delivery, manual=True):
        error("delivery_not_retryable", "Cet envoi est déjà en cours ou a déjà été relancé", 409)
    send_claimed(db, delivery)
    audit(db, user.organization_id, "integration_delivery_retried", "integration_delivery", delivery.id,
          f"Envoi relancé vers « {connector.name} »", case_id=delivery.case_id, user_id=user.id,
          after={"status": delivery.status, "response_status": delivery.response_status})
    db.commit(); return {**serialize_delivery(delivery), **delivery_result(delivery)}


def export_rows(db: Session, user: models.User, filters: CaseFilters):
    cases = db.scalars(case_query(user.organization_id, filters).limit(10000)).all()
    keys = [key for (key,) in db.execute(select(models.FieldDefinition.key).join(models.CaseType).where(models.CaseType.organization_id == user.organization_id, models.FieldDefinition.is_active.is_(True)).distinct()).all()]
    rows = []
    for case in cases:
        payload = case_payload(db, case)
        row = {"reference": case.external_reference, "title": case.title, "sender_email": case.sender_email, "status": case.status, "completeness_score": case.completeness_score, "risk_level": case.risk_level, "received_at": case.received_at.isoformat()}
        row.update({key: payload["values"].get(key, {}).get("value", "") for key in keys}); rows.append(row)
    return rows, keys

# JSON when ``format=json``; otherwise a file to download (CSV by default, or XLSX).
@router.get(
    "/api/v1/integrations/export",
    response_model=CaseExportOut,
    responses={200: {"content": {
        "text/csv": {"schema": {"type": "string"}},
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {"schema": {"type": "string", "format": "binary"}},
    }}},
)
def export_data(format: str = "csv", q: str | None = None, status: str | None = None, case_type_id: str | None = None, scope: str | None = None, user: models.User = Depends(require("cases.export")), db: Session = Depends(get_db)):
    if format not in {"csv", "xlsx", "json"}: error("export_format_invalid", "Format d’export invalide", 422)
    rows, keys = export_rows(db, user, CaseFilters(q=q, status=status, case_type_id=case_type_id, scope=scope))
    if format == "json": return {"schema_version": "1.0", "items": rows, "total": len(rows)}
    headers = ["reference", "title", "sender_email", "status", "completeness_score", "risk_level", "received_at", *keys]
    if format == "csv":
        csv_output = StringIO(); writer = csv.DictWriter(csv_output, fieldnames=headers, delimiter=";"); writer.writeheader(); writer.writerows(rows)
        content: str | bytes = "\ufeff" + csv_output.getvalue(); media_type = "text/csv; charset=utf-8"; filename = "dossiers-mailpilot-enrichis.csv"
    else:
        workbook = Workbook(); sheet = workbook.active; sheet.title = "Dossiers"; sheet.append(headers)
        for row in rows: sheet.append([row.get(header, "") for header in headers])
        xlsx_output = BytesIO(); workbook.save(xlsx_output); content = xlsx_output.getvalue(); media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"; filename = "dossiers-mailpilot-enrichis.xlsx"
    audit(db, user.organization_id, "integration_exported", "case", "bulk", "Export enrichi des dossiers", user_id=user.id, after={"count": len(rows), "format": format}); db.commit()
    return Response(content=content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'})

# Keys that were not built are left out, as before: no ``mapping`` without a mapping.
@router.get("/api/v1/integrations/cases/{case_id}", response_model=CasePayloadOut, response_model_exclude_unset=True)
def export_case_json(case_id: str, mapping_id: str | None = None, user: models.User = Depends(require("cases.export")), db: Session = Depends(get_db)):
    case = tenant_item(db, models.Case, case_id, user); mapping = tenant_item(db, models.IntegrationMapping, mapping_id, user) if mapping_id else None
    if mapping and mapping.status != "published": error("mapping_not_published", "Le mapping doit être publié", 409)
    return case_payload(db, case, mapping)
