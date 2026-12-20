from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import allow, error, paginated, tenant_item
from ..database import get_db, utcnow
from ..services import audit

router = APIRouter(prefix="/api/v1/reviews", tags=["reviews"])


@router.get("")
def list_reviews(
    status: str | None = None,
    priority: str | None = None,
    assigned_to: str | None = None,
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(allow("admin", "reviewer", "operator")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(models.HumanReview, models.Case)
        .join(models.Case)
        .where(models.Case.organization_id == user.organization_id)
    )
    if user.role == "reviewer":
        stmt = stmt.where(models.HumanReview.assigned_to == user.id)
    elif assigned_to:
        stmt = stmt.where(models.HumanReview.assigned_to == assigned_to)
    if status:
        stmt = stmt.where(models.HumanReview.status == status)
    if priority:
        stmt = stmt.where(models.HumanReview.priority == priority)
    rows = db.execute(stmt.order_by(models.HumanReview.created_at.desc())).all()
    users = {
        item.id: item.full_name
        for item in db.scalars(
            select(models.User).where(models.User.organization_id == user.organization_id)
        ).all()
    }
    items = []
    for review, case in rows:
        evidence = db.scalars(
            select(models.ValidationResult).where(
                models.ValidationResult.case_id == case.id,
                models.ValidationResult.result.in_(["warning", "human_review", "blocked"]),
            )
        ).all()
        items.append(
            {
                "id": review.id,
                "case_id": case.id,
                "case_reference": case.external_reference,
                "case_title": case.title,
                "reason": review.reason,
                "priority": review.priority,
                "status": review.status,
                "assigned_to": review.assigned_to,
                "assigned_name": users.get(review.assigned_to),
                "locked_by": review.locked_by,
                "due_at": review.due_at,
                "decision": review.decision,
                "comment": review.comment,
                "created_at": review.created_at,
                "evidence": evidence,
            }
        )
    return paginated(items, page, page_size)


@router.get("/{review_id}")
def review_detail(
    review_id: str,
    user: models.User = Depends(allow("admin", "reviewer", "operator")),
    db: Session = Depends(get_db),
):
    review = tenant_item(db, models.HumanReview, review_id, user)
    if user.role == "reviewer" and review.assigned_to != user.id:
        error("unauthorized_action", "Cette revue ne vous est pas affectée", 403)
    case = tenant_item(db, models.Case, review.case_id, user)
    evidence = db.scalars(
        select(models.ValidationResult)
        .where(
            models.ValidationResult.case_id == case.id,
            models.ValidationResult.result.in_(["warning", "human_review", "blocked"]),
        )
        .order_by(models.ValidationResult.created_at.desc())
    ).all()
    history = db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.case_id == case.id,
            models.AuditEvent.entity_type == "human_review",
        )
        .order_by(models.AuditEvent.created_at)
    ).all()
    return {
        "review": review,
        "case": {
            "id": case.id,
            "reference": case.external_reference,
            "title": case.title,
            "status": case.status,
        },
        "evidence": evidence,
        "history": history,
    }


@router.post("/{review_id}/assign", response_model=schemas.ReviewAssignment)
def assign_review(
    review_id: str,
    body: schemas.AssignReview,
    user: models.User = Depends(allow("admin", "operator")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.HumanReview, review_id, user)
    assignee = tenant_item(db, models.User, body.assigned_to, user)
    if assignee.role not in {"reviewer", "operator", "admin"} or not assignee.is_active:
        error(
            "invalid_assignee",
            "Sélectionnez un utilisateur actif autorisé à revoir un dossier",
        )
    before = {"assigned_to": item.assigned_to}
    item.assigned_to = assignee.id
    item.assigned_at = utcnow()
    item.due_at = body.due_at
    item.locked_by = None
    item.locked_at = None
    audit(
        db,
        user.organization_id,
        "review_assigned",
        "review",
        item.id,
        "Revue affectée",
        case_id=item.case_id,
        user_id=user.id,
        before=before,
        after={
            "assigned_to": assignee.id,
            "due_at": body.due_at.isoformat() if body.due_at else None,
        },
    )
    db.commit()
    return {
        "id": item.id,
        "assigned_to": item.assigned_to,
        "assigned_name": assignee.full_name,
        "status": item.status,
    }


@router.post("/{review_id}/claim")
def claim_review(
    review_id: str,
    user: models.User = Depends(allow("admin", "reviewer", "operator")),
    db: Session = Depends(get_db),
):
    item = db.scalar(
        select(models.HumanReview)
        .join(models.Case)
        .where(
            models.HumanReview.id == review_id,
            models.Case.organization_id == user.organization_id,
        )
        .with_for_update()
    )
    if not item:
        error("not_found", "Revue introuvable", 404)
    if item.status == "resolved":
        error("review_already_resolved", "Cette revue est déjà terminée", 409)
    if item.assigned_to and item.assigned_to != user.id and user.role == "reviewer":
        error(
            "review_assigned_to_another",
            "Cette revue est affectée à un autre utilisateur",
            409,
        )
    if item.locked_by and item.locked_by != user.id:
        error(
            "review_locked",
            "Cette revue est déjà en cours de traitement par un autre utilisateur",
            409,
        )
    if not item.assigned_to:
        item.assigned_to = user.id
        item.assigned_at = utcnow()
    item.locked_by = user.id
    item.locked_at = utcnow()
    item.status = "in_progress"
    audit(
        db,
        user.organization_id,
        "review_claimed",
        "review",
        item.id,
        "Revue prise en charge",
        case_id=item.case_id,
        user_id=user.id,
    )
    db.commit()
    return {"id": item.id, "status": item.status, "locked_by": item.locked_by}


@router.post("/{review_id}/resolve")
def resolve_review(
    review_id: str,
    body: schemas.ResolveReview,
    user: models.User = Depends(allow("admin", "reviewer")),
    db: Session = Depends(get_db),
):
    item = db.scalar(
        select(models.HumanReview)
        .join(models.Case)
        .where(
            models.HumanReview.id == review_id,
            models.Case.organization_id == user.organization_id,
        )
        .with_for_update()
    )
    if not item:
        error("not_found", "Revue introuvable", 404)
    if item.status == "resolved":
        error("review_already_resolved", "Cette revue est déjà terminée", 409)
    if user.role == "reviewer" and item.assigned_to != user.id:
        error("review_not_assigned", "Cette revue ne vous est pas affectée", 403)
    if item.locked_by != user.id:
        error(
            "review_not_claimed",
            "Prenez d'abord la revue en charge avant de décider",
            409,
        )
    item.status = "resolved"
    item.decision = body.decision
    item.comment = body.comment
    item.resolved_at = utcnow()
    item.locked_by = user.id
    item.locked_at = utcnow()
    case = db.get(models.Case, item.case_id)
    if not case:
        error("not_found", "Dossier introuvable", 404)
    case.status = body.decision
    case.completed_at = utcnow()
    case.current_step = "human_decision"
    audit(
        db,
        user.organization_id,
        "human_decision",
        "review",
        item.id,
        "Décision humaine",
        case_id=case.id,
        user_id=user.id,
        after=body.model_dump(),
    )
    from ..integrations.service import queue_event

    deliveries = queue_event(db, case, f"case.{body.decision}")
    db.commit()
    if deliveries:
        from ..workers import deliver_integration_event

        for delivery in deliveries:
            deliver_integration_event.delay(delivery.id)
    if body.decision == "approved" and body.notify_sender:
        from ..mail import queue_completion_notice

        queue_completion_notice(case, user.id)
    if body.decision == "rejected" and body.notify_sender and (body.sender_message or "").strip():
        from ..mail import queue_rejection_notice

        queue_rejection_notice(case, user.id, body.sender_message or "")
    return item
