from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require, paginate
from ..database import get_db

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])


class AuditLogEventOut(BaseModel):
    """A journal row as it has always been answered: every column, under its attribute
    name (hence ``metadata_``)."""

    id: str
    created_at: datetime
    updated_at: datetime
    organization_id: str
    case_id: str | None
    user_id: str | None
    event_type: str
    entity_type: str
    entity_id: str
    message: str
    previous_value: dict[str, Any] | None
    new_value: dict[str, Any] | None
    metadata_: dict[str, Any]
    model_config = {"from_attributes": True}


class AuditLogPage(BaseModel):
    items: list[AuditLogEventOut]
    page: int
    page_size: int
    total: int


@router.get("", response_model=AuditLogPage)
def audit_log(
    page: int = 1,
    page_size: int = 50,
    user: models.User = Depends(require("audit.view")),
    db: Session = Depends(get_db),
):
    statement = (
        select(models.AuditEvent)
        .where(models.AuditEvent.organization_id == user.organization_id)
        .order_by(models.AuditEvent.created_at.desc(), models.AuditEvent.id)
    )
    return paginate(db, statement, page, page_size)
