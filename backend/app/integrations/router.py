import csv
from io import BytesIO, StringIO
from uuid import uuid4

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from openpyxl import Workbook
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import allow, current_user, error, tenant_item
from ..case_search import CaseFilters, case_query
from ..database import get_db, utcnow
from ..services import audit
from .security import DestinationRefused, check_destination
from .service import case_payload, deliver

router = APIRouter(tags=["integrations"])

EVENTS = {"case.completed", "case.approved", "case.rejected", "case.exception", "case.incomplete"}
CONNECTOR_TYPES = {"generic_http", "erp", "crm", "ged"}
TEST_EVENT = "integration.test"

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

def serialize_mapping(item: models.IntegrationMapping) -> dict:
    return {"id": item.id, "family_id": item.family_id, "previous_version_id": item.previous_version_id,
            "name": item.name, "target_system": item.target_system, "case_type_id": item.case_type_id,
            "field_mapping": item.field_mapping, "version": item.version, "status": item.status,
            "published_at": item.published_at, "created_at": item.created_at, "updated_at": item.updated_at}

def serialize_connector(item: models.IntegrationConnector) -> dict:
    return {"id": item.id, "name": item.name, "connector_type": item.connector_type, "endpoint_url": item.endpoint_url,
            "event_types": item.event_types, "mapping_id": item.mapping_id, "status": item.status,
            "has_secret": bool(item.encrypted_secret), "last_delivery_at": item.last_delivery_at,
            "last_delivery_error": item.last_delivery_error, "created_at": item.created_at, "updated_at": item.updated_at}

@router.get("/api/v1/integrations/mappings")
def list_mappings(user: models.User = Depends(current_user), db: Session = Depends(get_db)):
    return [serialize_mapping(item) for item in db.scalars(select(models.IntegrationMapping).where(models.IntegrationMapping.organization_id == user.organization_id).order_by(models.IntegrationMapping.created_at.desc())).all()]

@router.post("/api/v1/integrations/mappings")
def create_mapping(body: MappingIn, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    if body.case_type_id: tenant_item(db, models.CaseType, body.case_type_id, user)
    family_id = str(uuid4())
    item = models.IntegrationMapping(organization_id=user.organization_id, family_id=family_id, name=body.name,
        target_system=body.target_system, field_mapping=body.field_mapping, case_type_id=body.case_type_id)
    db.add(item); db.flush()
    audit(db, user.organization_id, "integration_mapping_created", "integration_mapping", item.id, "Mapping d’intégration créé", user_id=user.id); db.commit()
    return serialize_mapping(item)

@router.post("/api/v1/integrations/mappings/{mapping_id}/versions")
def version_mapping(mapping_id: str, body: MappingIn, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    source = tenant_item(db, models.IntegrationMapping, mapping_id, user)
    version = (db.scalar(select(func.max(models.IntegrationMapping.version)).where(models.IntegrationMapping.family_id == source.family_id)) or 0) + 1
    item = models.IntegrationMapping(organization_id=user.organization_id, family_id=source.family_id, previous_version_id=source.id,
        name=body.name, target_system=body.target_system, field_mapping=body.field_mapping, case_type_id=body.case_type_id, version=version)
    db.add(item); db.commit(); return serialize_mapping(item)

@router.post("/api/v1/integrations/mappings/{mapping_id}/publish")
def publish_mapping(mapping_id: str, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationMapping, mapping_id, user)
    if not item.field_mapping: error("mapping_empty", "Ajoutez au moins un champ au mapping", 409)
    db.query(models.IntegrationMapping).filter(models.IntegrationMapping.family_id == item.family_id, models.IntegrationMapping.id != item.id, models.IntegrationMapping.status == "published").update({"status": "archived"})
    item.status = "published"; item.published_at = utcnow(); db.commit(); return serialize_mapping(item)

@router.get("/api/v1/integrations/connectors")
def list_connectors(user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    return [serialize_connector(item) for item in db.scalars(select(models.IntegrationConnector).where(models.IntegrationConnector.organization_id == user.organization_id).order_by(models.IntegrationConnector.created_at.desc())).all()]

@router.post("/api/v1/integrations/connectors")
def create_connector(body: ConnectorIn, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    if body.connector_type not in CONNECTOR_TYPES: error("connector_type_invalid", "Type de connecteur invalide", 422)
    if set(body.event_types) - EVENTS: error("event_type_invalid", "Événement d’intégration invalide", 422)
    try:
        check_destination(str(body.endpoint_url))
    except DestinationRefused as exc:
        error("connector_destination_refused", str(exc), 422)
    if body.mapping_id:
        mapping = tenant_item(db, models.IntegrationMapping, body.mapping_id, user)
        if mapping.status != "published": error("mapping_not_published", "Publiez le mapping avant de l’utiliser", 409)
    encrypted_secret = None
    if body.secret:
        from ..security import cipher
        encrypted_secret = cipher().encrypt(body.secret.encode()).decode()
    item = models.IntegrationConnector(organization_id=user.organization_id, name=body.name, connector_type=body.connector_type,
        endpoint_url=str(body.endpoint_url), event_types=list(dict.fromkeys(body.event_types)), mapping_id=body.mapping_id,
        encrypted_secret=encrypted_secret, status="enabled" if body.enabled else "disabled")
    db.add(item); db.commit(); return serialize_connector(item)

@router.post("/api/v1/integrations/connectors/{connector_id}/test")
def test_connector(connector_id: str, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    delivery = models.IntegrationDelivery(organization_id=user.organization_id, connector_id=item.id, event_type=TEST_EVENT, payload={"event": "integration.test", "data": {"message": "MailPilot connector test"}})
    db.add(delivery); db.flush(); deliver(db, delivery); db.commit(); return {"id": delivery.id, "status": delivery.status, "response_status": delivery.response_status, "error": delivery.error}

class ConnectorUpdate(BaseModel):
    enabled: bool


@router.patch("/api/v1/integrations/connectors/{connector_id}")
def update_connector(connector_id: str, body: ConnectorUpdate, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    item.status = "enabled" if body.enabled else "disabled"
    audit(db, user.organization_id, "integration_connector_updated", "integration_connector", item.id,
          f"Connecteur « {item.name} » {'activé' if body.enabled else 'désactivé'}", user_id=user.id)
    db.commit(); return serialize_connector(item)


@router.get("/api/v1/integrations/connectors/{connector_id}/deliveries")
def list_deliveries(connector_id: str, user: models.User = Depends(allow("admin")), db: Session = Depends(get_db)):
    item = tenant_item(db, models.IntegrationConnector, connector_id, user)
    rows = db.scalars(select(models.IntegrationDelivery).where(models.IntegrationDelivery.connector_id == item.id)
                      .order_by(models.IntegrationDelivery.created_at.desc()).limit(100)).all()
    return [{"id": row.id, "event_type": row.event_type, "case_id": row.case_id, "status": row.status,
             "attempt_count": row.attempt_count, "response_status": row.response_status, "error": row.error,
             "created_at": row.created_at, "delivered_at": row.delivered_at} for row in rows]


def export_rows(db: Session, user: models.User, filters: CaseFilters):
    cases = db.scalars(case_query(user.organization_id, filters).limit(10000)).all()
    keys = [key for (key,) in db.execute(select(models.FieldDefinition.key).join(models.CaseType).where(models.CaseType.organization_id == user.organization_id, models.FieldDefinition.is_active.is_(True)).distinct()).all()]
    rows = []
    for case in cases:
        payload = case_payload(db, case)
        row = {"reference": case.external_reference, "title": case.title, "sender_email": case.sender_email, "status": case.status, "completeness_score": case.completeness_score, "risk_level": case.risk_level, "received_at": case.received_at.isoformat()}
        row.update({key: payload["values"].get(key, {}).get("value", "") for key in keys}); rows.append(row)
    return rows, keys

@router.get("/api/v1/integrations/export")
def export_data(format: str = "csv", q: str | None = None, status: str | None = None, case_type_id: str | None = None, user: models.User = Depends(current_user), db: Session = Depends(get_db)):
    if format not in {"csv", "xlsx", "json"}: error("export_format_invalid", "Format d’export invalide", 422)
    rows, keys = export_rows(db, user, CaseFilters(q=q, status=status, case_type_id=case_type_id))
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

@router.get("/api/v1/integrations/cases/{case_id}")
def export_case_json(case_id: str, mapping_id: str | None = None, user: models.User = Depends(current_user), db: Session = Depends(get_db)):
    case = tenant_item(db, models.Case, case_id, user); mapping = tenant_item(db, models.IntegrationMapping, mapping_id, user) if mapping_id else None
    if mapping and mapping.status != "published": error("mapping_not_published", "Le mapping doit être publié", 409)
    return case_payload(db, case, mapping)
