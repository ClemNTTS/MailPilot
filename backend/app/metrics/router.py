"""The dashboard figures, counted by the database.

Every number here used to be computed in Python over every case, step and attachment of
the organisation: fine for a demonstration, twenty seconds at fifty thousand cases. Each
block is now one aggregate query; nothing is loaded row by row.
"""

from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require
from ..database import get_db
from ..permissions import can
from .responses import MetricsOut

router = APIRouter(prefix="/api/v1/metrics", tags=["metrics"])

ACTIVITY_DAYS = 14
# Statuses a case reaches without waiting on a person or on the sender.
SETTLED_STATUSES = {"complete", "approved", "completed"}


def count_if(condition: ColumnElement[bool]) -> ColumnElement[int]:
    """How many rows satisfy the condition; NULL (read as 0) on an empty set."""
    return func.sum(case((condition, 1), else_=0))


def daily_activity(
    db: Session, organization_id: str, today: date, days: int = ACTIVITY_DAYS
) -> list[dict]:
    """Cases received per day over the last ``days`` days, oldest first, gaps included."""
    start = today - timedelta(days=days - 1)
    buckets = {
        (start + timedelta(days=offset)).isoformat(): {"received": 0, "settled": 0}
        for offset in range(days)
    }
    day = func.date(models.Case.created_at)
    for label, received, settled in db.execute(
        select(day, func.count(), count_if(models.Case.status.in_(SETTLED_STATUSES)))
        .where(
            models.Case.organization_id == organization_id,
            models.Case.created_at >= datetime.combine(start, datetime.min.time()),
        )
        .group_by(day)
    ):
        # PostgreSQL answers a date, SQLite its text.
        bucket = buckets.get(str(label)[:10])
        if bucket is not None:
            bucket["received"] = received
            bucket["settled"] = int(settled or 0)
    return [{"date": label, **counts} for label, counts in buckets.items()]


def step_figures(db: Session, organization_id: str) -> tuple[dict, dict[str, float]]:
    """Totals over every pipeline step, and the AI cost per case type, in one pass."""
    step = models.PipelineStep
    tokens = func.coalesce(step.metrics["tokens"].as_float(), 0)
    duration = step.metrics["duration_ms"].as_float()
    priced = step.metrics["cost_known"].as_boolean()
    extraction = step.name == "structured_extraction"
    # An engine without a configured price reports tokens and no cost: the total is then
    # unknown, and showing it as zero euros would be false.
    unpriced = and_(
        tokens > 0,
        or_(priced.is_(False), and_(priced.is_(None), func.coalesce(step.ai_cost, 0) == 0)),
    )
    rows = db.execute(
        select(
            models.Case.case_type_id,
            func.count(step.id),
            count_if(step.status == "failed"),
            func.sum(func.coalesce(step.ai_cost, 0)),
            func.sum(tokens),
            func.sum(duration),
            func.count(duration),
            count_if(extraction),
            count_if(and_(extraction, step.status == "completed")),
            count_if(unpriced),
        )
        .select_from(models.Case)
        .outerjoin(step, step.case_id == models.Case.id)
        .where(models.Case.organization_id == organization_id)
        .group_by(models.Case.case_type_id)
    ).all()
    names: dict[str, str] = {
        type_id: name
        for type_id, name in db.execute(
            select(models.CaseType.id, models.CaseType.name).where(
                models.CaseType.organization_id == organization_id
            )
        )
    }
    totals = dict.fromkeys(
        ("steps", "failed", "cost", "tokens", "duration", "timed", "extractions", "extracted"), 0.0
    )
    unpriced_steps = 0
    by_type: dict[str, float] = {}
    for type_id, *figures, without_price in rows:
        for key, value in zip(totals, figures, strict=True):
            totals[key] += float(value or 0)
        unpriced_steps += int(without_price or 0)
        name = names.get(type_id, "Inconnu")
        by_type[name] = round(by_type.get(name, 0) + float(figures[2] or 0), 8)
    return {**totals, "cost_known": unpriced_steps == 0}, by_type


@router.get("", response_model=MetricsOut)
def metrics(
    user: models.User = Depends(require("dashboard.view")),
    db: Session = Depends(get_db),
):
    organization_id = user.organization_id
    mine = models.Case.organization_id == organization_id
    by_status: dict[str, int] = {
        status: count
        for status, count in db.execute(
            select(models.Case.status, func.count()).where(mine).group_by(models.Case.status)
        )
    }
    total = sum(by_status.values())
    steps, costs_by_type = step_figures(db, organization_id)
    executions, failed_executions = db.execute(
        select(
            func.count(models.PipelineExecution.id),
            count_if(models.PipelineExecution.status == "failed"),
        )
        .join(models.Case, models.Case.id == models.PipelineExecution.case_id)
        .where(mine)
    ).one()
    files, file_bytes, quarantined = db.execute(
        select(
            func.count(models.Attachment.id),
            func.sum(models.Attachment.size),
            count_if(models.Attachment.extraction_status == "quarantined"),
        )
        .join(models.Case, models.Case.id == models.Attachment.case_id)
        .where(mine)
    ).one()
    unresolved = models.HumanReview.status != "resolved"
    reviews, open_reviews, waiting = db.execute(
        select(
            func.count(models.HumanReview.id),
            count_if(unresolved),
            # What still waits for this user: nobody has it yet, or it is theirs.
            count_if(
                and_(
                    unresolved,
                    or_(
                        models.HumanReview.assigned_to.is_(None),
                        models.HumanReview.assigned_to == user.id,
                    ),
                )
            ),
        )
        .join(models.Case, models.Case.id == models.HumanReview.case_id)
        .where(mine)
    ).one()
    mailboxes = db.scalars(
        select(models.Mailbox).where(models.Mailbox.organization_id == user.organization_id)
    ).all()
    return {
        "activity": daily_activity(db, organization_id, datetime.now(UTC).date()),
        "by_status": by_status,
        "total": total,
        "human_review_rate": (
            round(100 * by_status.get("human_review", 0) / total, 2) if total else 0
        ),
        "pipeline": {
            "executions": executions,
            "failed_executions": int(failed_executions or 0),
            "steps": int(steps["steps"]),
            "failed_steps": int(steps["failed"]),
            "error_rate": round(100 * steps["failed"] / steps["steps"], 2) if steps["steps"] else 0,
            "average_latency_ms": (
                round(steps["duration"] / steps["timed"], 2) if steps["timed"] else 0
            ),
            "extraction_success_rate": (
                round(100 * steps["extracted"] / steps["extractions"], 2)
                if steps["extractions"]
                else 0
            ),
        },
        # What the engine costs is a matter of administration, not of daily work.
        "ai": (
            {
                "tokens": int(steps["tokens"]),
                "estimated_cost": round(steps["cost"], 8),
                "cost_known": steps["cost_known"],
                "cost_by_type": costs_by_type,
            }
            if can(user, "settings.manage")
            else None
        ),
        "files": {
            "count": files,
            "bytes": int(file_bytes or 0),
            "quarantined": int(quarantined or 0),
        },
        "reviews": {
            "total": reviews,
            "open": int(open_reviews or 0),
            "waiting": int(waiting or 0),
        },
        "mailboxes": [
            {
                "id": item.id,
                "name": item.name,
                "status": item.status,
                # A box that only sends: its IMAP host is a reserved placeholder name.
                "send_only": item.host.endswith(".invalid") and not item.sync_enabled,
                "last_sync_at": item.last_sync_at,
                "last_uid_processed": item.last_uid_processed,
                "last_sync_duration_ms": item.last_sync_duration_ms,
                "last_sync_message_count": item.last_sync_message_count,
            }
            for item in mailboxes
        ],
    }
