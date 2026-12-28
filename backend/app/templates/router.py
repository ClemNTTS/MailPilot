import hashlib
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, error, paginate, tenant_item
from ..database import get_db, settings
from ..file_security import inspect_file
from ..office import detect
from ..services import audit
from ..storage import put, signed_url
from ..workers import generate_document, scan_template_security
from .responses import GeneratedDocumentQueuedOut, TemplateDetailOut, TemplatePage

router = APIRouter(tags=["templates"])


def template_field_keys(db: Session, organization_id: str) -> set[str]:
    keys = db.scalars(
        select(models.FieldDefinition.key)
        .join(models.CaseType)
        .where(models.CaseType.organization_id == organization_id)
    ).all()
    return set(keys) | {"case.reference", "case.title"}


def validated_template_mapping(
    db: Session,
    item: models.DocumentTemplate,
    organization_id: str,
) -> dict[str, str]:
    detected = set(item.detected_variables or [])
    mapping = dict(item.variable_mapping or {})
    missing = sorted(detected - set(mapping))
    extra = sorted(set(mapping) - detected)
    allowed = template_field_keys(db, organization_id)
    unknown = sorted({target for target in mapping.values() if target not in allowed})
    if missing or extra or unknown:
        error(
            "template_mapping_invalid",
            "Le mapping du template est incomplet ou contient des champs inconnus",
        )
    return mapping


def queue_generated_document(
    db: Session,
    case: models.Case,
    template: models.DocumentTemplate,
    user_id: str | None,
) -> models.GeneratedDocument:
    validated_template_mapping(db, template, case.organization_id)
    filename = f"{case.external_reference}-{template.name}.{template.file_type}"
    key = f"{case.organization_id}/generated/{case.id}/{uuid4()}-{filename}"
    item = models.GeneratedDocument(
        case_id=case.id,
        template_id=template.id,
        filename=filename,
        storage_key=key,
        generated_by=user_id,
        generation_status="queued",
    )
    db.add(item)
    db.flush()
    audit(
        db,
        case.organization_id,
        "document_generation_queued",
        "generated_document",
        item.id,
        "Génération de document mise en file",
        case_id=case.id,
        user_id=user_id,
        after={"template_id": template.id, "template_version": template.version},
    )
    return item


@router.get("/api/v1/templates", response_model=TemplatePage)
def list_templates(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("templates.view")),
    db: Session = Depends(get_db),
):
    statement = (
        select(models.DocumentTemplate)
        .where(models.DocumentTemplate.organization_id == user.organization_id)
        .order_by(models.DocumentTemplate.created_at.desc())
    )
    return paginate(db, statement, page, page_size)


@router.post("/api/v1/templates", response_model=schemas.TemplateVersion)
async def upload_template(
    name: str = Form(...),
    description: str = Form(""),
    file: UploadFile = File(...),
    user: models.User = Depends(require("templates.manage")),
    db: Session = Depends(get_db),
):
    data = await file.read()
    kind = (file.filename or "").rsplit(".", -1)[-1].lower()
    if kind not in {"docx", "pptx", "xlsx"}:
        error("template_type_invalid", "Format Office non pris en charge")
    organization_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == user.organization_id
        )
    )
    maximum = (
        (organization_settings.attachment_max_size_mb if organization_settings else 15)
        * 1024
        * 1024
    )
    inspection = inspect_file(
        data,
        file.filename,
        file.content_type or "",
        maximum,
    )
    if not inspection.accepted:
        error(
            inspection.reason or "unsupported_file_type",
            "Le template ne respecte pas la politique de sécurité",
        )
    try:
        variables = detect(data, kind)
    except ValueError as exc:
        error("template_structure_unsupported", str(exc))
    allowed = template_field_keys(db, user.organization_id)
    mapping = {variable: variable for variable in variables if variable in allowed}
    key = (
        f"{user.organization_id}/templates/{hashlib.sha256(data).hexdigest()}-{inspection.filename}"
    )
    put(key, data, inspection.detected_mime)
    latest = (
        db.scalar(
            select(func.max(models.DocumentTemplate.version)).where(
                models.DocumentTemplate.organization_id == user.organization_id,
                models.DocumentTemplate.name == name,
            )
        )
        or 0
    )
    item = models.DocumentTemplate(
        organization_id=user.organization_id,
        name=name,
        description=description,
        file_type=kind,
        original_filename=inspection.filename,
        storage_key=key,
        detected_variables=variables,
        variable_mapping=mapping,
        version=latest + 1,
        status="draft",
        security_status="queued" if settings.clamav_enabled else "not_enabled",
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "template_uploaded",
        "document_template",
        item.id,
        "Template importé en brouillon",
        user_id=user.id,
        after={"version": item.version, "variables": variables},
    )
    db.commit()
    db.refresh(item)
    if settings.clamav_enabled:
        scan_template_security.delay(item.id)
    return item


@router.get("/api/v1/templates/{template_id}", response_model=TemplateDetailOut)
def template_detail(
    template_id: str,
    user: models.User = Depends(require("templates.view")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.DocumentTemplate, template_id, user)
    versions = db.scalars(
        select(models.DocumentTemplate)
        .where(
            models.DocumentTemplate.organization_id == user.organization_id,
            models.DocumentTemplate.name == item.name,
        )
        .order_by(models.DocumentTemplate.version.desc())
    ).all()
    fields = db.execute(
        select(
            models.FieldDefinition.key,
            models.FieldDefinition.label,
            models.CaseType.name,
        )
        .join(models.CaseType)
        .where(models.CaseType.organization_id == user.organization_id)
        .order_by(models.CaseType.name, models.FieldDefinition.order_index)
    ).all()
    unique_fields: dict[str, dict[str, str]] = {}
    for key, label, case_type in fields:
        unique_fields.setdefault(
            key,
            {"key": key, "label": label, "case_type": case_type},
        )
    return {
        "template": item,
        "versions": versions,
        "available_fields": [
            {
                "key": "case.reference",
                "label": "Référence du dossier",
                "case_type": "Système",
            },
            {
                "key": "case.title",
                "label": "Titre du dossier",
                "case_type": "Système",
            },
        ]
        + list(unique_fields.values()),
    }


@router.patch(
    "/api/v1/templates/{template_id}",
    response_model=schemas.TemplateVersion,
)
def update_template(
    template_id: str,
    body: schemas.TemplateUpdate,
    user: models.User = Depends(require("templates.manage")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.DocumentTemplate, template_id, user)
    if item.status != "draft":
        error(
            "published_template_immutable",
            "Une version publiée est immuable. Créez une nouvelle version.",
            409,
        )
    detected = set(item.detected_variables or [])
    extra = set(body.variable_mapping) - detected
    if extra:
        error(
            "template_variable_unknown",
            f"Variables inconnues : {', '.join(sorted(extra))}",
        )
    allowed = template_field_keys(db, user.organization_id)
    unknown = set(body.variable_mapping.values()) - allowed
    if unknown:
        error(
            "template_field_unknown",
            f"Champs inconnus : {', '.join(sorted(unknown))}",
        )
    before = {
        "name": item.name,
        "description": item.description,
        "variable_mapping": item.variable_mapping,
    }
    item.variable_mapping = body.variable_mapping
    if body.name:
        item.name = body.name
    if body.description is not None:
        item.description = body.description
    audit(
        db,
        user.organization_id,
        "template_updated",
        "document_template",
        item.id,
        "Mapping du template modifié",
        user_id=user.id,
        before=before,
        after={
            "name": item.name,
            "description": item.description,
            "variable_mapping": item.variable_mapping,
        },
    )
    db.commit()
    return item


@router.post(
    "/api/v1/templates/{template_id}/publish",
    response_model=schemas.TemplateVersion,
)
def publish_template(
    template_id: str,
    user: models.User = Depends(require("templates.manage")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.DocumentTemplate, template_id, user)
    if item.status == "published":
        return item
    if settings.clamav_enabled and item.security_status != "clean":
        if item.security_status in {"pending", "queued"}:
            error(
                "template_security_pending",
                "L'analyse antivirus du template n'est pas terminée",
                409,
            )
        if item.security_status in {"infected", "quarantined"}:
            error(
                "template_quarantined",
                "Ce template a été placé en quarantaine",
                423,
            )
        error(
            "template_security_failed",
            "L'analyse antivirus du template a échoué",
            409,
        )
    validated_template_mapping(db, item, user.organization_id)
    db.query(models.DocumentTemplate).filter(
        models.DocumentTemplate.organization_id == user.organization_id,
        models.DocumentTemplate.name == item.name,
        models.DocumentTemplate.id != item.id,
        models.DocumentTemplate.status == "published",
    ).update({"status": "superseded"}, synchronize_session=False)
    item.status = "published"
    audit(
        db,
        user.organization_id,
        "template_published",
        "document_template",
        item.id,
        "Template publié",
        user_id=user.id,
        after={"version": item.version},
    )
    db.commit()
    return item


@router.post(
    "/api/v1/templates/{template_id}/versions",
    response_model=schemas.TemplateVersion,
)
def create_template_version(
    template_id: str,
    user: models.User = Depends(require("templates.manage")),
    db: Session = Depends(get_db),
):
    source = tenant_item(db, models.DocumentTemplate, template_id, user)
    latest = (
        db.scalar(
            select(func.max(models.DocumentTemplate.version)).where(
                models.DocumentTemplate.organization_id == user.organization_id,
                models.DocumentTemplate.name == source.name,
            )
        )
        or source.version
    )
    item = models.DocumentTemplate(
        organization_id=source.organization_id,
        name=source.name,
        description=source.description,
        file_type=source.file_type,
        original_filename=source.original_filename,
        storage_key=source.storage_key,
        detected_variables=list(source.detected_variables or []),
        variable_mapping=dict(source.variable_mapping or {}),
        version=latest + 1,
        status="draft",
        security_status=source.security_status,
        security_detail=source.security_detail,
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "template_version_created",
        "document_template",
        item.id,
        "Nouvelle version de template créée",
        user_id=user.id,
        before={"source_id": source.id, "version": source.version},
        after={"version": item.version},
    )
    db.commit()
    return item


@router.post("/api/v1/templates/{template_id}/test", response_model=GeneratedDocumentQueuedOut)
def test_template(
    template_id: str,
    body: schemas.TemplateTest,
    user: models.User = Depends(require("documents.generate")),
    db: Session = Depends(get_db),
):
    template = tenant_item(db, models.DocumentTemplate, template_id, user)
    case = tenant_item(db, models.Case, body.case_id, user)
    item = queue_generated_document(db, case, template, user.id)
    db.commit()
    task = generate_document.delay(item.id)
    return {
        "id": item.id,
        "filename": item.filename,
        "status": "queued",
        "task_id": task.id,
    }


@router.post(
    "/api/v1/cases/{case_id}/generate/{template_id}", response_model=GeneratedDocumentQueuedOut
)
def generate(
    case_id: str,
    template_id: str,
    user: models.User = Depends(require("documents.generate")),
    db: Session = Depends(get_db),
):
    case = tenant_item(db, models.Case, case_id, user)
    template = tenant_item(db, models.DocumentTemplate, template_id, user)
    if template.status != "published":
        error(
            "template_not_published",
            "Publiez le template avant de générer un document",
            409,
        )
    item = queue_generated_document(db, case, template, user.id)
    db.commit()
    task = generate_document.delay(item.id)
    return {
        "id": item.id,
        "filename": item.filename,
        "status": "queued",
        "task_id": task.id,
    }


@router.get("/api/v1/generated-documents/{document_id}/download", response_class=RedirectResponse)
def download_generated_document(
    document_id: str,
    user: models.User = Depends(require("cases.download")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.GeneratedDocument, document_id, user)
    if item.generation_status != "completed":
        error(
            "document_not_ready",
            "Le document n'est pas encore disponible",
            409,
        )
    if not item.storage_key:
        error(
            "document_retention_deleted",
            "Ce document a été supprimé selon la politique de rétention",
            410,
        )
    case = db.get(models.Case, item.case_id)
    audit(
        db,
        user.organization_id,
        "document_downloaded",
        "generated_document",
        item.id,
        "Document généré téléchargé",
        case_id=case.id if case else None,
        user_id=user.id,
        after={"filename": item.filename},
    )
    db.commit()
    return RedirectResponse(
        signed_url(item.storage_key),
        status_code=307,
        headers={"Cache-Control": "no-store"},
    )
