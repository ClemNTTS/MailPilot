from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require
from ..database import get_db, settings
from ..services import audit
from .responses import SettingsOut

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])


def get_or_create_settings(db: Session, organization_id: str) -> models.OrganizationSettings:
    item = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == organization_id
        )
    )
    if not item:
        item = models.OrganizationSettings(organization_id=organization_id)
        db.add(item)
        db.commit()
        db.refresh(item)
    return item


@router.get("", response_model=SettingsOut)
def get_settings(
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    item = get_or_create_settings(db, user.organization_id)
    return {
        "settings": schemas.OrganizationSettingsIn.model_validate(item, from_attributes=True),
        "mistral_configured": bool(settings.mistral_api_key),
    }


@router.patch("", response_model=schemas.OrganizationSettingsIn)
def update_settings(
    body: schemas.OrganizationSettingsIn,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> schemas.OrganizationSettingsIn:
    item = get_or_create_settings(db, user.organization_id)
    for key, value in body.model_dump().items():
        setattr(item, key, value)
    audit(
        db,
        user.organization_id,
        "settings_updated",
        "organization_settings",
        item.id,
        "Paramètres opérationnels mis à jour",
        user_id=user.id,
    )
    db.commit()
    return schemas.OrganizationSettingsIn.model_validate(item, from_attributes=True)
