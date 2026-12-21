from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..api.dependencies import require
from ..permissions import can
from ..database import get_db

router = APIRouter(prefix="/api/v1/metrics", tags=["metrics"])

ACTIVITY_DAYS = 14
# Statuses a case reaches without waiting on a person or on the sender.
SETTLED_STATUSES = {"complete", "approved", "completed"}


def daily_activity(
    cases: Iterable[tuple[datetime, str]], today: date, days: int = ACTIVITY_DAYS
) -> list[dict]:
    """Cases received per day over the last ``days`` days, oldest first, gaps included."""
    start = today - timedelta(days=days - 1)
    buckets = {
        start + timedelta(days=offset): {"received": 0, "settled": 0} for offset in range(days)
    }
    for created_at, status in cases:
        bucket = buckets.get(created_at.date())
        if bucket is None:
            continue
        bucket["received"] += 1
        bucket["settled"] += status in SETTLED_STATUSES
    return [{"date": day.isoformat(), **counts} for day, counts in buckets.items()]


def _cost_known(steps: Sequence[models.PipelineStep]) -> bool:
    """Whether the summed AI cost is a real figure.

    An engine without a configured price reports tokens and no cost: the total is then
    unknown, and showing it as zero euros would be false.
    """
    return not any(
        int((step.metrics or {}).get("tokens", 0) or 0) > 0
        and not (step.metrics or {}).get("cost_known", bool(step.ai_cost))
        for step in steps
    )


@router.get("")
def metrics(
    user: models.User = Depends(require("dashboard.view")),
    db: Session = Depends(get_db),
):
    cases = db.scalars(
        select(models.Case).where(models.Case.organization_id == user.organization_id)
    ).all()
    by_status: dict[str, int] = {}
    for case in cases:
        by_status[case.status] = by_status.get(case.status, 0) + 1
    case_ids = {case.id for case in cases}
    steps = (
        db.scalars(
            select(models.PipelineStep).where(models.PipelineStep.case_id.in_(case_ids))
        ).all()
        if case_ids
        else []
    )
    executions = (
        db.scalars(
            select(models.PipelineExecution).where(models.PipelineExecution.case_id.in_(case_ids))
        ).all()
        if case_ids
        else []
    )
    attachments = (
        db.scalars(select(models.Attachment).where(models.Attachment.case_id.in_(case_ids))).all()
        if case_ids
        else []
    )
    reviews = (
        db.scalars(select(models.HumanReview).where(models.HumanReview.case_id.in_(case_ids))).all()
        if case_ids
        else []
    )
    durations = [
        float((step.metrics or {}).get("duration_ms", 0))
        for step in steps
        if (step.metrics or {}).get("duration_ms") is not None
    ]
    tokens = sum(int((step.metrics or {}).get("tokens", 0) or 0) for step in steps)
    cost = sum(step.ai_cost or 0 for step in steps)
    cost_known = _cost_known(steps)
    failed_steps = sum(step.status == "failed" for step in steps)
    extractions = [step for step in steps if step.name == "structured_extraction"]
    costs_by_case: dict[str, float] = {}
    for step in steps:
        costs_by_case[step.case_id] = round(
            costs_by_case.get(step.case_id, 0) + (step.ai_cost or 0),
            8,
        )
    type_names = {
        case_type.id: case_type.name
        for case_type in db.scalars(
            select(models.CaseType).where(models.CaseType.organization_id == user.organization_id)
        ).all()
    }
    costs_by_type: dict[str, float] = {}
    for case in cases:
        name = type_names.get(case.case_type_id, "Inconnu")
        costs_by_type[name] = round(
            costs_by_type.get(name, 0) + costs_by_case.get(case.id, 0),
            8,
        )
    mailboxes = db.scalars(
        select(models.Mailbox).where(models.Mailbox.organization_id == user.organization_id)
    ).all()
    return {
        "activity": daily_activity(
            ((case.created_at, case.status) for case in cases), datetime.now(UTC).date()
        ),
        "by_status": by_status,
        "total": len(cases),
        "human_review_rate": (
            round(100 * sum(case.status == "human_review" for case in cases) / len(cases), 2)
            if cases
            else 0
        ),
        "pipeline": {
            "executions": len(executions),
            "failed_executions": sum(item.status == "failed" for item in executions),
            "steps": len(steps),
            "failed_steps": failed_steps,
            "error_rate": round(100 * failed_steps / len(steps), 2) if steps else 0,
            "average_latency_ms": (round(sum(durations) / len(durations), 2) if durations else 0),
            "extraction_success_rate": (
                round(
                    100
                    * sum(step.status == "completed" for step in extractions)
                    / len(extractions),
                    2,
                )
                if extractions
                else 0
            ),
        },
        # What the engine costs is a matter of administration, not of daily work.
        "ai": (
            {
                "tokens": tokens,
                "estimated_cost": round(cost, 8),
                "cost_known": cost_known,
                "cost_by_case": costs_by_case,
                "cost_by_type": costs_by_type,
            }
            if can(user, "settings.manage")
            else None
        ),
        "files": {
            "count": len(attachments),
            "bytes": sum(item.size for item in attachments),
            "quarantined": sum(item.extraction_status == "quarantined" for item in attachments),
        },
        "reviews": {
            "total": len(reviews),
            "open": sum(item.status != "resolved" for item in reviews),
            # What still waits for this user: nobody has it yet, or it is theirs.
            "waiting": sum(
                item.status != "resolved" and item.assigned_to in (None, user.id)
                for item in reviews
            ),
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
