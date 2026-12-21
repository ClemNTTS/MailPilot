from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require, current_user, error
from ..database import get_db
from ..services import audit

router = APIRouter(prefix="/api/v1/organization", tags=["organization"])


@router.get("", response_model=schemas.OrganizationOut)
def organization(
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> models.Organization | None:
    return db.get(models.Organization, user.organization_id)


@router.patch("", response_model=schemas.OrganizationOut)
def update_organization(
    body: schemas.OrganizationUpdate,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> models.Organization:
    organization = db.get(models.Organization, user.organization_id)
    if not organization:
        error("not_found", "Organisation introuvable", 404)
    before = {"name": organization.name}
    organization.name = body.name
    audit(
        db,
        user.organization_id,
        "organization_updated",
        "organization",
        organization.id,
        "Organisation modifiée",
        user_id=user.id,
        before=before,
        after=body.model_dump(),
    )
    db.commit()
    return organization
