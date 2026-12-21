from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, error, paginated
from ..database import get_db
from ..services import audit
from .installer import install_preset
from .presets import CATALOG, catalog_item

router = APIRouter(prefix="/api/v1/case-type-catalog", tags=["case-type-catalog"])


def _annotated(db: Session, organization_id: str) -> list[dict]:
    installed = db.scalars(
        select(models.CaseType)
        .where(
            models.CaseType.organization_id == organization_id,
            models.CaseType.catalog_key.is_not(None),
        )
        .order_by(models.CaseType.version.desc())
    ).all()
    by_key: dict[str, models.CaseType] = {}
    for item in installed:
        if item.catalog_key:
            by_key.setdefault(item.catalog_key, item)
    return [
        {
            **preset,
            "installed": preset["key"] in by_key,
            "installed_case_type_id": (
                by_key[preset["key"]].id if preset["key"] in by_key else None
            ),
            "installed_catalog_version": (
                by_key[preset["key"]].catalog_version if preset["key"] in by_key else None
            ),
            "update_available": (
                preset["key"] in by_key
                and (by_key[preset["key"]].catalog_version or 0) < preset["version"]
            ),
        }
        for preset in CATALOG
    ]


@router.get("", response_model=schemas.CatalogPage)
def list_catalog(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("case_types.view")),
    db: Session = Depends(get_db),
) -> dict:
    return paginated(_annotated(db, user.organization_id), page, page_size)


@router.get("/{preset_key}", response_model=schemas.CatalogPresetOut)
def get_preset(
    preset_key: str,
    user: models.User = Depends(require("case_types.view")),
    db: Session = Depends(get_db),
) -> dict:
    item = next(
        (item for item in _annotated(db, user.organization_id) if item["key"] == preset_key),
        None,
    )
    if not item:
        error("catalog_preset_not_found", "Préconfiguration introuvable.", 404)
    return item


@router.post("/{preset_key}/install", response_model=schemas.CaseTypeOut)
def install(
    preset_key: str,
    user: models.User = Depends(require("case_types.manage")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    preset = catalog_item(preset_key)
    if not preset:
        error("catalog_preset_not_found", "Préconfiguration introuvable.", 404)
    item = install_preset(
        db,
        organization_id=user.organization_id,
        preset=preset,
    )
    audit(
        db,
        user.organization_id,
        "catalog_preset_installed",
        "case_type",
        item.id,
        "Préconfiguration installée comme brouillon",
        user_id=user.id,
        after={"catalog_key": preset_key, "catalog_version": preset["version"]},
    )
    db.commit()
    return item


@router.post("/{preset_key}/update", response_model=schemas.CaseTypeOut)
def controlled_update(
    preset_key: str,
    user: models.User = Depends(require("case_types.manage")),
    db: Session = Depends(get_db),
) -> models.CaseType:
    preset = catalog_item(preset_key)
    if not preset:
        error("catalog_preset_not_found", "Préconfiguration introuvable.", 404)
    source = db.scalar(
        select(models.CaseType)
        .where(
            models.CaseType.organization_id == user.organization_id,
            models.CaseType.catalog_key == preset_key,
        )
        .order_by(models.CaseType.version.desc())
    )
    if not source:
        error(
            "catalog_preset_not_installed",
            "Installez cette préconfiguration avant de créer une mise à jour.",
            409,
        )
    item = install_preset(
        db,
        organization_id=user.organization_id,
        preset=preset,
        source=source,
    )
    audit(
        db,
        user.organization_id,
        "catalog_preset_updated",
        "case_type",
        item.id,
        "Mise à jour catalogue créée comme nouvelle version brouillon",
        user_id=user.id,
        before={"source_id": source.id, "version": source.version},
        after={"version": item.version, "catalog_version": preset["version"]},
    )
    db.commit()
    return item
