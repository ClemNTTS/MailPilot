"""One screen, « À traiter », for the decisions to take and the problems to fix."""

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import require
from ..database import get_db
from ..exceptions.router import visible_to as exceptions_visible_to
from ..reviews.router import visible_to as reviews_visible_to

router = APIRouter(prefix="/api/v1/work", tags=["work"])


@router.get("/summary", response_model=schemas.WorkSummary)
def work_summary(
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
) -> dict:
    """What is left to do, counted exactly as the two lists show it to this user."""
    decisions = db.scalar(
        reviews_visible_to(
            select(func.count(models.HumanReview.id))
            .join(models.Case)
            .where(
                models.Case.organization_id == user.organization_id,
                models.HumanReview.status != "resolved",
            ),
            user,
        )
    )
    problems = db.scalar(
        select(func.count(models.OperationalException.id)).where(
            models.OperationalException.organization_id == user.organization_id,
            models.OperationalException.status != "resolved",
            exceptions_visible_to(user),
        )
    )
    return {"decisions": {"open": decisions or 0}, "problems": {"open": problems or 0}}
