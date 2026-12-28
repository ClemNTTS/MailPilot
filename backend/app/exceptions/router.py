from collections.abc import Sequence
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Response
from sqlalchemy import ColumnElement, String, case, cast, func, or_, select, true
from sqlalchemy.orm import Session

from .. import models, schemas
from ..api.dependencies import error, escape_like, paginate, require, tenant_item
from ..database import get_db, utcnow
from ..permissions import can
from ..services import audit, validate_case
from . import responses
from .evidence import evidence_lines
from .service import refresh_organization

router = APIRouter(prefix="/api/v1/exceptions", tags=["exceptions"])

TYPE_LABELS = {
    "low_confidence": "Lecture peu sûre",
    "missing_document": "Document absent",
    "unreadable_document": "Document illisible",
    "source_inconsistency": "Informations contradictoires",
    "iban_changed": "IBAN nouveau ou modifié",
    "holder_mismatch": "Titulaire différent",
    "potential_duplicate": "Doublon possible",
    "prompt_injection": "Tentative de manipulation",
    "pipeline_error": "Traitement interrompu",
    "sync_error": "Boîte e-mail en panne",
    "credential_expiring": "Accès à une boîte bientôt expiré",
    "automatic_reply_blocked": "Réponse automatique non envoyée",
    "sla_breach": "Délai dépassé",
}


PRIORITY_LABELS = {"low": "Basse", "normal": "Normale", "high": "Haute", "urgent": "Urgente"}


def person(db: Session, user_id: str | None) -> str:
    """The name to show for whoever holds an item."""
    holder = db.get(models.User, user_id) if user_id else None
    return holder.full_name if holder else "une autre personne"


def is_visible(item: models.OperationalException, user: models.User) -> bool:
    """An incident without a case is a matter of installation (a mailbox that fails, a
    secret that expires): only who administers the installation can act on it."""
    return can(user, "incidents.see_technical") or item.case_id is not None


def visible_to(user: models.User) -> ColumnElement[bool]:
    """``is_visible`` as a condition the database applies."""
    if can(user, "incidents.see_technical"):
        return true()
    return models.OperationalException.case_id.is_not(None)


# Columns a list may be sorted by; anything else falls back to the date.
SORTABLE = {
    name: getattr(models.OperationalException, name)
    for name in ("created_at", "updated_at", "status", "exception_type", "risk_level", "cause")
}


def _visible_item(db: Session, exception_id: str, user: models.User) -> models.OperationalException:
    item = tenant_item(db, models.OperationalException, exception_id, user)
    if not is_visible(item, user):
        error("not_found", "Ressource introuvable", 404)
    return item


def assignee_for(
    db: Session,
    user_id: str,
    user: models.User,
    permission: str = "incidents.handle",
    message: str = "Sélectionnez une personne active habilitée à régler un problème.",
) -> models.User:
    assignee = db.get(models.User, user_id)
    if not assignee or assignee.organization_id != user.organization_id:
        error("not_found", "Utilisateur introuvable", 404)
    if not assignee.is_active or assignee.is_service or not can(assignee, permission):
        error("invalid_assignee", message, 422)
    return assignee


def _out_many(db: Session, items: Sequence[models.OperationalException]) -> list[dict]:
    """A page of incidents with their case, comments and history: three queries in all."""
    if not items:
        return []
    ids = [item.id for item in items]
    cases = {
        case.id: case
        for case in db.scalars(
            select(models.Case).where(
                models.Case.id.in_({item.case_id for item in items if item.case_id} or {""})
            )
        )
    }
    comments: dict[str, list[models.ExceptionComment]] = {}
    for comment in db.scalars(
        select(models.ExceptionComment)
        .where(models.ExceptionComment.exception_id.in_(ids))
        .order_by(models.ExceptionComment.created_at)
    ):
        comments.setdefault(comment.exception_id, []).append(comment)
    history: dict[str, list[dict]] = {}
    for event in db.scalars(
        select(models.AuditEvent)
        .where(
            models.AuditEvent.organization_id == items[0].organization_id,
            models.AuditEvent.entity_type == "operational_exception",
            models.AuditEvent.entity_id.in_(ids),
        )
        .order_by(models.AuditEvent.created_at.desc())
    ):
        history.setdefault(event.entity_id, []).append(
            {
                "id": event.id,
                "event_type": event.event_type,
                "message": event.message,
                "created_at": event.created_at.isoformat(),
                "user_id": event.user_id,
            }
        )
    out = []
    for item in items:
        case = cases.get(item.case_id or "")
        out.append(
            {
                **schemas.OperationalExceptionOut.model_validate(item).model_dump(),
                "evidence_lines": evidence_lines(item.evidence),
                "case_reference": case.external_reference if case else None,
                "case_title": case.title if case else None,
                "comments": comments.get(item.id, []),
                "history": history.get(item.id, []),
            }
        )
    return out


def _out(db: Session, item: models.OperationalException) -> dict:
    return _out_many(db, [item])[0]


@router.get("", response_model=schemas.OperationalExceptionPage)
def list_exceptions(
    q: str = "",
    status: str = "open",
    exception_type: str = "",
    risk_level: str = "",
    priority: str = "",
    assigned_to: str = "",
    case_id: str = "",
    sort_by: str = "priority",
    sort_direction: str = "desc",
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
) -> dict:
    incident = models.OperationalException
    statement = (
        select(incident)
        .outerjoin(models.Case, models.Case.id == incident.case_id)
        .where(incident.organization_id == user.organization_id, visible_to(user))
    )
    if status == "todo":
        statement = statement.where(incident.status != "resolved")
    elif status:
        statement = statement.where(incident.status == status)
    if case_id:
        statement = statement.where(incident.case_id == case_id)
    if exception_type:
        statement = statement.where(incident.exception_type == exception_type)
    if risk_level:
        statement = statement.where(incident.risk_level == risk_level)
    if priority:
        statement = statement.where(incident.priority == priority)
    if assigned_to == "unassigned":
        statement = statement.where(incident.assigned_to.is_(None))
    elif assigned_to:
        statement = statement.where(incident.assigned_to == assigned_to)
    if q.strip():
        needle = q.strip().casefold()
        pattern = f"%{escape_like(q.strip())}%"
        # A person searches the words on screen: the labels, not the stored keys.
        types = [key for key, label in TYPE_LABELS.items() if needle in label.casefold()]
        priorities = [key for key, label in PRIORITY_LABELS.items() if needle in label.casefold()]
        statement = statement.where(
            or_(
                incident.cause.ilike(pattern, escape="\\"),
                models.Case.external_reference.ilike(pattern, escape="\\"),
                models.Case.title.ilike(pattern, escape="\\"),
                cast(incident.evidence, String).ilike(pattern, escape="\\"),
                incident.exception_type.in_(types or [""]),
                incident.priority.in_(priorities or [""]),
            )
        )
    descending = sort_direction == "desc"
    if sort_by == "priority":
        rank = case(
            {"low": 0, "normal": 1, "high": 2, "urgent": 3}, value=incident.priority, else_=0
        )
        order = rank.asc() if sort_direction == "asc" else rank.desc()
    elif sort_by == "sla_due_at":
        # Without a deadline, last when the nearest come first.
        due = func.coalesce(incident.sla_due_at, datetime(9999, 12, 31))
        order = due.desc() if descending else due.asc()
    else:
        column = SORTABLE.get(sort_by, incident.created_at)
        order = column.desc() if descending else column.asc()
    result = paginate(
        db, statement.order_by(order, incident.created_at.desc(), incident.id), page, page_size
    )
    return {**result, "items": _out_many(db, result["items"])}


@router.post("/refresh", response_model=responses.ExceptionsRefreshedOut)
def refresh(
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    known = set(
        db.scalars(
            select(models.OperationalException.id).where(
                models.OperationalException.organization_id == user.organization_id
            )
        )
    )
    refresh_organization(db, user.organization_id)
    # Counted as the list shows it: an incident this user cannot see is not announced.
    created = sum(
        item.id not in known and is_visible(item, user)
        for item in db.scalars(
            select(models.OperationalException).where(
                models.OperationalException.organization_id == user.organization_id
            )
        )
    )
    audit(
        db,
        user.organization_id,
        "exceptions_refreshed",
        "organization",
        user.organization_id,
        "Liste des problèmes actualisée",
        user_id=user.id,
        after={"created": created},
    )
    db.commit()
    return {"created": created}


@router.get("/views", response_model=list[schemas.ExceptionSavedViewOut])
def list_views(
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
) -> list[models.ExceptionSavedView]:
    return list(
        db.scalars(
            select(models.ExceptionSavedView)
            .where(
                models.ExceptionSavedView.organization_id == user.organization_id,
                (
                    (models.ExceptionSavedView.user_id == user.id)
                    | (models.ExceptionSavedView.is_shared.is_(True))
                ),
            )
            .order_by(models.ExceptionSavedView.name)
        ).all()
    )


@router.post("/views", response_model=schemas.ExceptionSavedViewOut)
def save_view(
    body: schemas.ExceptionSavedViewIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> models.ExceptionSavedView:
    item = models.ExceptionSavedView(
        organization_id=user.organization_id,
        user_id=user.id,
        **body.model_dump(),
    )
    db.add(item)
    db.flush()
    audit(
        db,
        user.organization_id,
        "exception_view_created",
        "exception_saved_view",
        item.id,
        "Vue des problèmes enregistrée",
        user_id=user.id,
        after={"name": item.name, "filters": item.filters},
    )
    db.commit()
    return item


@router.delete("/views/{view_id}", status_code=204)
def delete_view(
    view_id: str,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> Response:
    item = tenant_item(db, models.ExceptionSavedView, view_id, user)
    if item.user_id != user.id and not can(user, "views.share"):
        error("unauthorized_action", "Seul le propriétaire peut supprimer cette vue.", 403)
    db.delete(item)
    db.commit()
    return Response(status_code=204)


@router.post("/bulk", response_model=responses.ExceptionsUpdatedOut)
def bulk_action(
    body: schemas.ExceptionBulkIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    items = [_visible_item(db, item_id, user) for item_id in dict.fromkeys(body.ids)]
    before = {
        item.id: {"assigned_to": item.assigned_to, "priority": item.priority, "status": item.status}
        for item in items
    }
    field = {"assign": "assigned_to", "priority": "priority", "resolve": "status"}[body.action]
    if body.action == "assign":
        assigned_to = body.assigned_to or body.user_id
        if not assigned_to:
            error("assignee_required", "Choisissez la personne à qui affecter ces problèmes.", 422)
        assignee = assignee_for(db, assigned_to, user)
        for item in items:
            item.assigned_to = assignee.id
    elif body.action == "priority":
        if not body.priority:
            error("priority_required", "Choisissez une priorité.")
        for item in items:
            item.priority = body.priority
    else:
        if not body.resolution or len(body.resolution.strip()) < 2:
            error("resolution_required", "Expliquez la résolution.")
        for item in items:
            _resolve(db, item, user, body.resolution, True)
    for item in items:
        audit(
            db,
            user.organization_id,
            f"exception_bulk_{body.action}",
            "operational_exception",
            item.id,
            "Action groupée appliquée",
            case_id=item.case_id,
            user_id=user.id,
            before={field: before[item.id][field]},
            after={field: getattr(item, field)},
        )
    db.commit()
    return {"updated": len(items)}


@router.get("/{exception_id}", response_model=schemas.OperationalExceptionOut)
def get_exception(
    exception_id: str,
    user: models.User = Depends(require("work.view")),
    db: Session = Depends(get_db),
) -> dict:
    return _out(db, _visible_item(db, exception_id, user))


@router.post("/{exception_id}/lock", response_model=schemas.OperationalExceptionOut)
def lock_exception(
    exception_id: str,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    item = _visible_item(db, exception_id, user)
    if (
        item.locked_by
        and item.locked_by != user.id
        and item.locked_at
        and item.locked_at > utcnow() - timedelta(minutes=30)
    ):
        error(
            "exception_locked",
            f"Ce problème est déjà pris en charge par {person(db, item.locked_by)}.",
            409,
            {"locked_by": item.locked_by, "locked_at": item.locked_at.isoformat()},
        )
    before = {"locked_by": item.locked_by}
    item.locked_by = user.id
    item.locked_at = utcnow()
    audit(
        db,
        user.organization_id,
        "exception_locked",
        "operational_exception",
        item.id,
        "Problème pris en charge",
        case_id=item.case_id,
        user_id=user.id,
        before=before,
        after={"locked_by": user.id},
    )
    db.commit()
    return _out(db, item)


@router.post("/{exception_id}/unlock", response_model=schemas.OperationalExceptionOut)
def unlock_exception(
    exception_id: str,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    item = _visible_item(db, exception_id, user)
    if item.locked_by not in {None, user.id} and not can(user, "incidents.override"):
        error(
            "exception_locked",
            f"Ce problème est pris en charge par {person(db, item.locked_by)} : "
            "seule cette personne peut le rendre.",
            409,
        )
    before = {"locked_by": item.locked_by}
    item.locked_by = None
    item.locked_at = None
    if before["locked_by"]:
        audit(
            db,
            user.organization_id,
            "exception_unlocked",
            "operational_exception",
            item.id,
            "Problème rendu disponible",
            case_id=item.case_id,
            user_id=user.id,
            before=before,
            after={"locked_by": None},
        )
    db.commit()
    return _out(db, item)


@router.patch("/{exception_id}/assign", response_model=schemas.OperationalExceptionOut)
def assign_exception(
    exception_id: str,
    body: schemas.ExceptionAssignIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    item = _visible_item(db, exception_id, user)
    if body.user_id:
        assignee_for(db, body.user_id, user)
    before = {"assigned_to": item.assigned_to}
    item.assigned_to = body.user_id
    audit(
        db,
        user.organization_id,
        "exception_assigned",
        "operational_exception",
        item.id,
        "Affectation du problème modifiée",
        case_id=item.case_id,
        user_id=user.id,
        before=before,
        after={"assigned_to": body.user_id},
    )
    db.commit()
    return _out(db, item)


@router.patch("/{exception_id}/priority", response_model=schemas.OperationalExceptionOut)
def prioritize_exception(
    exception_id: str,
    body: schemas.ExceptionPriorityIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    item = _visible_item(db, exception_id, user)
    before = {"priority": item.priority}
    item.priority = body.priority
    if before["priority"] != body.priority:
        audit(
            db,
            user.organization_id,
            "exception_priority_changed",
            "operational_exception",
            item.id,
            "Priorité du problème modifiée",
            case_id=item.case_id,
            user_id=user.id,
            before=before,
            after={"priority": body.priority},
        )
    db.commit()
    return _out(db, item)


@router.post("/{exception_id}/comments", response_model=schemas.ExceptionCommentOut)
def comment_exception(
    exception_id: str,
    body: schemas.ExceptionCommentIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> models.ExceptionComment:
    item = _visible_item(db, exception_id, user)
    comment = models.ExceptionComment(
        exception_id=item.id,
        organization_id=user.organization_id,
        user_id=user.id,
        comment=body.comment,
    )
    db.add(comment)
    db.flush()
    audit(
        db,
        user.organization_id,
        "exception_commented",
        "operational_exception",
        item.id,
        "Commentaire ajouté",
        case_id=item.case_id,
        user_id=user.id,
    )
    db.commit()
    return comment


def _resolve(
    db: Session,
    item: models.OperationalException,
    user: models.User,
    resolution: str,
    recalculate: bool,
) -> None:
    item.status = "resolved"
    item.resolution = resolution
    item.resolved_by = user.id
    item.resolved_at = utcnow()
    item.locked_by = None
    item.locked_at = None
    if recalculate and item.case_id:
        case = db.get(models.Case, item.case_id)
        if case and case.organization_id == user.organization_id:
            validate_case(db, case)


@router.post("/{exception_id}/resolve", response_model=schemas.OperationalExceptionOut)
def resolve_exception(
    exception_id: str,
    body: schemas.ExceptionResolutionIn,
    user: models.User = Depends(require("incidents.handle")),
    db: Session = Depends(get_db),
) -> dict:
    item = _visible_item(db, exception_id, user)
    if item.locked_by not in {None, user.id} and not can(user, "incidents.override"):
        error(
            "exception_locked",
            f"Ce problème est pris en charge par {person(db, item.locked_by)}.",
            409,
        )
    _resolve(db, item, user, body.resolution, body.recalculate)
    audit(
        db,
        user.organization_id,
        "exception_resolved",
        "operational_exception",
        item.id,
        "Problème réglé et dossier recalculé" if body.recalculate else "Problème réglé",
        case_id=item.case_id,
        user_id=user.id,
        after={"resolution": body.resolution, "recalculated": body.recalculate},
    )
    db.commit()
    return _out(db, item)
