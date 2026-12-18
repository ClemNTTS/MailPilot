from uuid import uuid4

from fastapi import APIRouter, Depends, File, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai_config, models, schemas
from ..api.dependencies import allow, current_user, error, paginated, tenant_item
from ..case_type_config import configuration_errors, evaluate_configuration
from ..case_type_preview import preview_email
from ..case_type_versions import clone_as_draft, duplicate_as_new_type, publish_version
from ..database import get_db
from ..services import audit

router = APIRouter(tags=["case-types"])


@router.get("/api/v1/case-types", response_model=schemas.CaseTypePage)
def list_types(
    include_history: bool = False,
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    items = db.scalars(
        select(models.CaseType)
        .where(models.CaseType.organization_id == user.organization_id)
        .order_by(models.CaseType.family_id, models.CaseType.version.desc())
    ).all()
    if include_history:
        return paginated(list(items), page, page_size)
    latest: dict[str, models.CaseType] = {}
    for item in items:
        latest.setdefault(item.family_id or item.id, item)
    return paginated(list(latest.values()), page, page_size)


@router.get("/api/v1/case-types/{case_type_id}", response_model=schemas.CaseTypeOut)
def get_type(
    case_type_id: str,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> models.CaseType:
    return tenant_item(db, models.CaseType, case_type_id, user)


@router.post("/api/v1/case-types", response_model=schemas.CaseTypeOut)
def create_type(
    body: schemas.CaseTypeIn,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    item_id = str(uuid4())
    item = models.CaseType(
        id=item_id,
        family_id=item_id,
        organization_id=user.organization_id,
        status="draft",
        **body.model_dump(),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "case_type_created",
        "case_type",
        item.id,
        "Type de dossier créé",
        user_id=user.id,
        after={"version": 1, "status": "draft"},
    )
    db.commit()
    return item


@router.patch(
    "/api/v1/case-types/{case_type_id}",
    response_model=schemas.CaseTypeOut,
)
def update_type(
    case_type_id: str,
    body: schemas.CaseTypeIn,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    item = tenant_item(db, models.CaseType, case_type_id, user)
    if item.status != "draft":
        error(
            "published_version_immutable",
            "Une version publiée est immuable. Créez un nouveau brouillon.",
            409,
        )
    before = {
        "name": item.name,
        "description": item.description,
        "response_templates": item.response_templates,
        "decision_rules": item.decision_rules,
    }
    item.name = body.name
    item.description = body.description
    item.response_templates = {
        key: template.model_dump() for key, template in body.response_templates.items()
    }
    item.decision_rules = body.decision_rules
    audit(
        db,
        user.organization_id,
        "case_type_updated",
        "case_type",
        item.id,
        "Brouillon modifié",
        user_id=user.id,
        before=before,
        after=body.model_dump(),
    )
    db.commit()
    return item


@router.post(
    "/api/v1/case-types/{case_type_id}/versions",
    response_model=schemas.CaseTypeOut,
)
def create_type_version(
    case_type_id: str,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    source = tenant_item(db, models.CaseType, case_type_id, user)
    draft = clone_as_draft(db, source)
    audit(
        db,
        user.organization_id,
        "case_type_version_created",
        "case_type",
        draft.id,
        "Nouvelle version brouillon créée",
        user_id=user.id,
        before={"source_id": source.id, "version": source.version},
        after={"version": draft.version},
    )
    db.commit()
    return draft


@router.post(
    "/api/v1/case-types/{case_type_id}/duplicate",
    response_model=schemas.CaseTypeOut,
)
def duplicate_type(
    case_type_id: str,
    body: schemas.CaseTypeDuplicate,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
):
    source = tenant_item(db, models.CaseType, case_type_id, user)
    duplicate = duplicate_as_new_type(db, source, body.name)
    audit(
        db,
        user.organization_id,
        "case_type_duplicated",
        "case_type",
        duplicate.id,
        "Type de dossier dupliqué",
        user_id=user.id,
        before={"source_id": source.id, "source_version": source.version},
        after={"name": duplicate.name, "version": duplicate.version},
    )
    db.commit()
    return duplicate


@router.get(
    "/api/v1/case-types/{case_type_id}/versions",
    response_model=schemas.CaseTypePage,
)
def type_versions(
    case_type_id: str,
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    item = tenant_item(db, models.CaseType, case_type_id, user)
    family_id = item.family_id or item.id
    items = db.scalars(
        select(models.CaseType)
        .where(
            models.CaseType.organization_id == user.organization_id,
            models.CaseType.family_id == family_id,
        )
        .order_by(models.CaseType.version.desc())
    ).all()
    return paginated(list(items), page, page_size)


@router.post(
    "/api/v1/case-types/{case_type_id}/publish",
    response_model=schemas.CaseTypeOut,
)
def publish(
    case_type_id: str,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    item = tenant_item(db, models.CaseType, case_type_id, user)
    fields = db.scalars(
        select(models.FieldDefinition).where(models.FieldDefinition.case_type_id == item.id)
    ).all()
    if not fields:
        error("case_type_has_no_fields", "Ajoutez au moins un champ avant publication")
    config_errors = configuration_errors(list(fields))
    if config_errors:
        error(
            "invalid_case_type_configuration",
            "Corrigez la configuration avant publication",
            detail={"errors": config_errors},
        )
    publish_version(db, item)
    audit(
        db,
        user.organization_id,
        "case_type_published",
        "case_type",
        item.id,
        "Version publiée",
        user_id=user.id,
        after={"version": item.version, "mailboxes_migrated": True},
    )
    db.commit()
    return item


@router.post("/api/v1/case-types/{case_type_id}/test")
def test_case_type(
    case_type_id: str,
    body: schemas.CaseTypeTestIn,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> dict:
    tenant_item(db, models.CaseType, case_type_id, user)
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == case_type_id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    return evaluate_configuration(list(fields), body.values)


@router.post(
    "/api/v1/case-types/{case_type_id}/test-email",
    response_model=schemas.CaseTypeEmailPreview,
)
async def test_case_type_email(
    case_type_id: str,
    file: UploadFile = File(...),
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
):
    case_type = tenant_item(db, models.CaseType, case_type_id, user)
    if not (file.filename or "").casefold().endswith(".eml"):
        error("email_test_type_invalid", "Importez un fichier .eml")
    raw = await file.read()
    if not raw or len(raw) > 25 * 1024 * 1024:
        error(
            "email_test_size_invalid",
            "Le fichier EML est vide ou dépasse 25 Mo",
            413,
        )
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == case_type.id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == user.organization_id
        )
    )
    maximum = (org_settings.attachment_max_size_mb if org_settings else 15) * 1024 * 1024
    with ai_config.use(ai_config.for_organization(db, user.organization_id)):
        result = preview_email(
            raw,
            list(fields),
            maximum_attachment_bytes=maximum,
            ocr_enabled=org_settings.ocr_enabled if org_settings else True,
            ocr_languages=org_settings.ocr_languages if org_settings else "fra+eng",
        )
    audit(
        db,
        user.organization_id,
        "case_type_email_tested",
        "case_type",
        case_type.id,
        "Configuration testée avec un e-mail sans création de dossier",
        user_id=user.id,
        after={
            "filename": file.filename,
            "attachments": len(result["attachments"]),
            "fields_found": sum(bool(item["found"]) for item in result["values"]),
            "prompt_injection_detected": result["prompt_injection_detected"],
        },
    )
    db.commit()
    return result


@router.get(
    "/api/v1/case-types/{case_type_id}/fields",
    response_model=schemas.FieldPage,
)
def fields(
    case_type_id: str,
    page: int = 1,
    page_size: int = 100,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    tenant_item(db, models.CaseType, case_type_id, user)
    items = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == case_type_id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    return paginated(list(items), page, page_size)


@router.post(
    "/api/v1/case-types/{case_type_id}/fields",
    response_model=schemas.FieldOut,
)
def create_field(
    case_type_id: str,
    body: schemas.FieldIn,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.FieldDefinition:
    case_type = tenant_item(db, models.CaseType, case_type_id, user)
    if case_type.status != "draft":
        error(
            "published_version_immutable",
            "Les champs d’une version publiée sont immuables",
            409,
        )
    item = models.FieldDefinition(case_type_id=case_type_id, **body.model_dump())
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "field_created",
        "field_definition",
        item.id,
        "Champ créé",
        user_id=user.id,
    )
    db.commit()
    return item


@router.patch("/api/v1/fields/{field_id}", response_model=schemas.FieldOut)
def update_field(
    field_id: str,
    body: schemas.FieldIn,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> models.FieldDefinition:
    item = db.get(models.FieldDefinition, field_id)
    if not item:
        error("not_found", "Champ introuvable", 404)
    case_type = tenant_item(db, models.CaseType, item.case_type_id, user)
    if case_type.status != "draft":
        error(
            "published_version_immutable",
            "Les champs d’une version publiée sont immuables",
            409,
        )
    for key, value in body.model_dump().items():
        setattr(item, key, value)
    audit(
        db,
        user.organization_id,
        "field_updated",
        "field_definition",
        item.id,
        "Champ modifié",
        user_id=user.id,
    )
    db.commit()
    return item


@router.delete("/api/v1/fields/{field_id}", status_code=204)
def delete_field(
    field_id: str,
    user: models.User = Depends(allow("admin")),
    db: Session = Depends(get_db),
) -> Response:
    item = db.get(models.FieldDefinition, field_id)
    if not item:
        error("not_found", "Champ introuvable", 404)
    case_type = tenant_item(db, models.CaseType, item.case_type_id, user)
    if case_type.status != "draft":
        error(
            "published_version_immutable",
            "Les champs d’une version publiée sont immuables",
            409,
        )
    audit(
        db,
        user.organization_id,
        "field_deleted",
        "field_definition",
        item.id,
        "Champ supprimé",
        user_id=user.id,
    )
    db.delete(item)
    db.commit()
    return Response(status_code=204)


@router.post("/api/v1/fields/optimize-description")
def optimize_description(
    body: dict,
    _user: models.User = Depends(allow("admin")),
) -> dict[str, str]:
    description = body.get("description", "")
    return {
        "proposal": (
            f"Information officielle permettant de vérifier : {description}. "
            "Indiquer la source documentaire précise."
        )
    }
