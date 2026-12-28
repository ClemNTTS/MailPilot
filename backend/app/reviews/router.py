from fastapi import APIRouter, Depends
from sqlalchemy import Select, or_, select
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import error, escape_like, paginate, require, tenant_item
from ..database import get_db, utcnow
from ..exceptions.router import assignee_for, person
from ..exceptions.service import DECISION_STATUSES, is_warning_review
from ..permissions import can
from ..services import audit
from . import responses

router = APIRouter(prefix="/api/v1/reviews", tags=["reviews"])

ALREADY_ANNOUNCED = (
    "Le dossier était déjà prêt : son correspondant et les connecteurs ont déjà été "
    "prévenus, rien n’est renvoyé."
)


def visible_to(stmt: Select, user: models.User) -> Select:
    """Without the right to see everything, one works on what is theirs and on what
    nobody has taken yet."""
    if not can(user, "decisions.see_all"):
        return stmt.where(
            or_(
                models.HumanReview.assigned_to == user.id,
                models.HumanReview.assigned_to.is_(None),
            )
        )
    return stmt


def is_visible(review: models.HumanReview, user: models.User) -> bool:
    return can(user, "decisions.see_all") or review.assigned_to in {None, user.id}


def already_announced(
    previous_status: str, decision: str, reviews: list[models.HumanReview]
) -> bool:
    """Approving a warning on a case that was already ready changes nothing for the outside:
    `case.completed` went to the connectors and the correspondent got « Dossier complet »
    when the case became ready. Saying it again would be a duplicate. A rejection is news."""
    return (
        decision == "approved"
        and previous_status in DECISION_STATUSES
        and bool(reviews)
        and all(is_warning_review(review) for review in reviews)
    )


def can_claim(review: models.HumanReview, user: models.User) -> bool:
    """True when `claim` would be accepted and would change something."""
    return (
        can(user, "decisions.decide")
        and review.status != "resolved"
        and is_visible(review, user)
        and review.locked_by is None
    )


def can_decide(review: models.HumanReview, user: models.User) -> bool:
    """True when `resolve` would be accepted right now: the user holds the review."""
    return (
        can(user, "decisions.decide")
        and review.status != "resolved"
        and review.locked_by == user.id
        and (can(user, "decisions.override") or review.assigned_to == user.id)
    )


@router.get("", response_model=responses.ReviewPage)
def list_reviews(
    status: str | None = None,
    priority: str | None = None,
    assigned_to: str | None = None,
    q: str = "",
    case_id: str | None = None,
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
):
    stmt = (
        select(models.HumanReview, models.Case)
        .join(models.Case)
        .where(models.Case.organization_id == user.organization_id)
    )
    stmt = visible_to(stmt, user)
    if assigned_to == "unassigned":
        stmt = stmt.where(models.HumanReview.assigned_to.is_(None))
    elif assigned_to:
        stmt = stmt.where(models.HumanReview.assigned_to == assigned_to)
    if status == "todo":
        stmt = stmt.where(models.HumanReview.status != "resolved")
    elif status:
        stmt = stmt.where(models.HumanReview.status == status)
    if priority:
        stmt = stmt.where(models.HumanReview.priority == priority)
    if case_id:
        stmt = stmt.where(models.HumanReview.case_id == case_id)
    if q.strip():
        needle = f"%{escape_like(q.strip())}%"
        stmt = stmt.where(
            or_(
                models.Case.external_reference.ilike(needle, escape="\\"),
                models.Case.title.ilike(needle, escape="\\"),
            )
        )
    result = paginate(
        db,
        stmt.order_by(models.HumanReview.created_at.desc(), models.HumanReview.id),
        page,
        page_size,
        rows=True,
    )
    rows = result["items"]
    # What blocks each case of the page, read at once rather than case by case.
    evidence_by_case: dict[str, list[models.ValidationResult]] = {}
    for finding in db.scalars(
        select(models.ValidationResult).where(
            models.ValidationResult.case_id.in_({case.id for _review, case in rows} or {""}),
            models.ValidationResult.result.in_(["warning", "human_review", "blocked"]),
        )
    ):
        evidence_by_case.setdefault(finding.case_id, []).append(finding)
    users = {
        item.id: item.full_name
        for item in db.scalars(
            select(models.User).where(models.User.organization_id == user.organization_id)
        ).all()
    }
    items = []
    for review, case in rows:
        evidence = evidence_by_case.get(case.id, [])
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
                "can_decide": can_decide(review, user),
                "can_claim": can_claim(review, user),
            }
        )
    return {**result, "items": items}


@router.get("/{review_id}", response_model=responses.ReviewDetailOut)
def review_detail(
    review_id: str,
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
):
    review = tenant_item(db, models.HumanReview, review_id, user)
    if not is_visible(review, user):
        error("unauthorized_action", "Cette décision ne vous est pas affectée", 403)
    case = tenant_item(db, models.Case, review.case_id, user)
    evidence = db.scalars(
        select(models.ValidationResult)
        .where(
            models.ValidationResult.case_id == case.id,
            models.ValidationResult.result.in_(["warning", "human_review", "blocked"]),
        )
        .order_by(models.ValidationResult.created_at.desc())
    ).all()
    # Read under the name `audit` is given below, and of this review only: the case may
    # carry another one, which this person may not open.
    history = db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.organization_id == user.organization_id,
            models.AuditEvent.entity_type == "review",
            models.AuditEvent.entity_id == review.id,
        )
        .order_by(models.AuditEvent.created_at, models.AuditEvent.id)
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
        "can_decide": can_decide(review, user),
        "can_claim": can_claim(review, user),
    }


@router.post("/{review_id}/assign", response_model=schemas.ReviewAssignment)
def assign_review(
    review_id: str,
    body: schemas.AssignReview,
    user: models.User = Depends(require("decisions.assign")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.HumanReview, review_id, user)
    if not is_visible(item, user):
        error("unauthorized_action", "Cette décision ne vous est pas affectée", 403)
    # Whoever receives a decision must be able to take it: given to an operator, it could be
    # neither claimed nor decided, and reviewers would no longer see it.
    assignee = assignee_for(
        db,
        body.assigned_to,
        user,
        "decisions.decide",
        "Sélectionnez une personne active habilitée à décider.",
    )
    before = {"assigned_to": item.assigned_to, "locked_by": item.locked_by}
    item.assigned_to = assignee.id
    item.assigned_at = utcnow()
    item.due_at = body.due_at
    item.locked_by = None
    item.locked_at = None
    if item.status == "in_progress":
        # The lock is gone: nobody is working on it until the new assignee takes it.
        item.status = "open"
    audit(
        db,
        user.organization_id,
        "review_assigned",
        "review",
        item.id,
        "Décision affectée",
        case_id=item.case_id,
        user_id=user.id,
        before=before,
        after={
            "assigned_to": assignee.id,
            "locked_by": None,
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


@router.post("/{review_id}/claim", response_model=responses.ReviewLockOut)
def claim_review(
    review_id: str,
    user: models.User = Depends(require("decisions.decide")),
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
        error("not_found", "Décision introuvable", 404)
    if item.status == "resolved":
        error("review_already_resolved", "Cette décision est déjà prise", 409)
    if item.assigned_to and item.assigned_to != user.id and not can(user, "decisions.override"):
        error(
            "review_assigned_to_another",
            f"Cette décision est affectée à {person(db, item.assigned_to)}",
            409,
        )
    if item.locked_by and item.locked_by != user.id:
        error(
            "review_locked",
            f"Cette décision est déjà prise en charge par {person(db, item.locked_by)}",
            409,
        )
    before = {"assigned_to": item.assigned_to, "locked_by": item.locked_by, "status": item.status}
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
        "Décision prise en charge",
        case_id=item.case_id,
        user_id=user.id,
        before=before,
        after={"assigned_to": item.assigned_to, "locked_by": user.id, "status": item.status},
    )
    db.commit()
    return {"id": item.id, "status": item.status, "locked_by": item.locked_by}


@router.post("/{review_id}/release", response_model=responses.ReviewLockOut)
def release_review(
    review_id: str,
    user: models.User = Depends(require("decisions.decide")),
    db: Session = Depends(get_db),
):
    """Give a review back without deciding, so that it does not stay blocked."""
    item = tenant_item(db, models.HumanReview, review_id, user)
    if not is_visible(item, user):
        error("unauthorized_action", "Cette décision ne vous est pas affectée", 403)
    if item.status == "resolved":
        error("review_already_resolved", "Cette décision est déjà prise", 409)
    if item.locked_by not in {None, user.id} and not can(user, "decisions.override"):
        error(
            "review_locked",
            f"Cette décision est prise en charge par {person(db, item.locked_by)} : "
            "seule cette personne peut la rendre",
            409,
        )
    before = {"locked_by": item.locked_by, "status": item.status}
    item.locked_by = None
    item.locked_at = None
    item.status = "open"
    if before["locked_by"]:
        audit(
            db,
            user.organization_id,
            "review_released",
            "review",
            item.id,
            "Décision rendue disponible",
            case_id=item.case_id,
            user_id=user.id,
            before=before,
            after={"locked_by": None, "status": item.status},
        )
    db.commit()
    return {"id": item.id, "status": item.status, "locked_by": item.locked_by}


@router.patch("/{review_id}/priority", response_model=responses.ReviewPriorityOut)
def prioritize_review(
    review_id: str,
    body: schemas.ReviewPriorityIn,
    user: models.User = Depends(require("decisions.assign")),
    db: Session = Depends(get_db),
):
    item = tenant_item(db, models.HumanReview, review_id, user)
    if not is_visible(item, user):
        error("unauthorized_action", "Cette décision ne vous est pas affectée", 403)
    if item.status == "resolved":
        error("review_already_resolved", "Cette décision est déjà prise", 409)
    before = {"priority": item.priority}
    item.priority = body.priority
    if before["priority"] != body.priority:
        audit(
            db,
            user.organization_id,
            "review_priority_changed",
            "review",
            item.id,
            "Priorité de la décision modifiée",
            case_id=item.case_id,
            user_id=user.id,
            before=before,
            after={"priority": body.priority},
        )
    db.commit()
    return {"id": item.id, "priority": item.priority, "status": item.status}


@router.post("/{review_id}/resolve", response_model=responses.ReviewResolvedOut)
def resolve_review(
    review_id: str,
    body: schemas.ResolveReview,
    user: models.User = Depends(require("decisions.decide")),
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
        error("not_found", "Décision introuvable", 404)
    if item.status == "resolved":
        error("review_already_resolved", "Cette décision est déjà prise", 409)
    if not can(user, "decisions.override") and item.assigned_to != user.id:
        error("review_not_assigned", "Cette décision ne vous est pas affectée", 403)
    if item.locked_by != user.id:
        error(
            "review_not_claimed",
            "Prenez d’abord cette décision en charge avant de trancher",
            409,
        )
    case = db.get(models.Case, item.case_id)
    if not case:
        error("not_found", "Dossier introuvable", 404)
    quiet = already_announced(case.status, body.decision, [item])
    item.status = "resolved"
    item.decision = body.decision
    item.comment = body.comment
    item.resolved_at = utcnow()
    item.locked_by = user.id
    item.locked_at = utcnow()
    case.status = body.decision
    case.completed_at = (case.completed_at if quiet else None) or utcnow()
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
        after={**body.model_dump(), "already_announced": quiet},
    )
    from ..integrations.service import queue_event

    deliveries = [] if quiet else queue_event(db, case, f"case.{body.decision}")
    db.commit()
    if deliveries:
        from ..workers import deliver_integration_event

        for delivery in deliveries:
            deliver_integration_event.delay(delivery.id)
    notified = False
    if body.decision == "approved" and body.notify_sender and not quiet:
        from ..mail import queue_completion_notice

        notified = queue_completion_notice(case, user.id)
    if body.decision == "rejected" and body.notify_sender and (body.sender_message or "").strip():
        from ..mail import queue_rejection_notice

        notified = queue_rejection_notice(case, user.id, body.sender_message or "")
    return {
        **{column.name: getattr(item, column.name) for column in item.__table__.columns},
        "sender_notified": bool(notified),
        "already_announced": quiet,
        "notice": ALREADY_ANNOUNCED if quiet else None,
    }
