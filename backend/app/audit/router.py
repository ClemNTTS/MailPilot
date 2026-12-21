from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require, paginated
from ..database import get_db

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])


@router.get("")
def audit_log(
    page: int = 1,
    page_size: int = 50,
    user: models.User = Depends(require("audit.view")),
    db: Session = Depends(get_db),
):
    items = db.scalars(
        select(models.AuditEvent)
        .where(models.AuditEvent.organization_id == user.organization_id)
        .order_by(models.AuditEvent.created_at.desc())
        .limit(1000)
    ).all()
    return paginated(list(items), page, page_size)
