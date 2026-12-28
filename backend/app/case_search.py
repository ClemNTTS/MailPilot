from dataclasses import dataclass

from sqlalchemy import Select, or_, select

from . import models

SORT_FIELDS = {
    "updated_at": models.Case.updated_at,
    "received_at": models.Case.received_at,
    "external_reference": models.Case.external_reference,
    "status": models.Case.status,
    "completeness_score": models.Case.completeness_score,
    "risk_level": models.Case.risk_level,
}


@dataclass(frozen=True)
class CaseFilters:
    q: str | None = None
    status: str | None = None
    risk_level: str | None = None
    case_type_id: str | None = None
    mailbox_id: str | None = None
    completeness_min: float | None = None
    completeness_max: float | None = None
    sort_by: str = "updated_at"
    sort_direction: str = "desc"
    # "open" leaves finished cases out, unless a status is asked for by name.
    scope: str | None = None


# Statuses after which nothing is left to do on a case: complete without a decision, or
# decided by a person.
# "off_topic": a message that opened no case to follow; nothing is expected of anyone.
FINISHED_STATUSES = ("complete", "completed", "ready", "approved", "rejected", "off_topic")


def case_query(organization_id: str, filters: CaseFilters) -> Select:
    stmt = select(models.Case).where(models.Case.organization_id == organization_id)
    if filters.scope == "open" and not filters.status:
        stmt = stmt.where(~models.Case.status.in_(FINISHED_STATUSES))
    if filters.status:
        stmt = stmt.where(
            models.Case.status.in_([value for value in filters.status.split(",") if value])
        )
    if filters.risk_level:
        stmt = stmt.where(models.Case.risk_level == filters.risk_level)
    if filters.case_type_id:
        stmt = stmt.where(models.Case.case_type_id == filters.case_type_id)
    if filters.mailbox_id:
        stmt = stmt.where(models.Case.mailbox_id == filters.mailbox_id)
    if filters.completeness_min is not None:
        stmt = stmt.where(models.Case.completeness_score >= filters.completeness_min)
    if filters.completeness_max is not None:
        stmt = stmt.where(models.Case.completeness_score <= filters.completeness_max)
    if filters.q:
        pattern = f"%{filters.q.strip()}%"
        value_match = (
            select(models.ExtractedFieldValue.id)
            .where(
                models.ExtractedFieldValue.case_id == models.Case.id,
                models.ExtractedFieldValue.display_value.ilike(pattern),
            )
            .exists()
        )
        stmt = stmt.where(
            or_(
                models.Case.title.ilike(pattern),
                models.Case.external_reference.ilike(pattern),
                models.Case.sender_email.ilike(pattern),
                value_match,
            )
        )
    column = SORT_FIELDS.get(filters.sort_by, models.Case.updated_at)
    stmt = stmt.order_by(
        column.asc() if filters.sort_direction == "asc" else column.desc(), models.Case.id
    )
    return stmt
