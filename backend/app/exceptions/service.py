from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..database import utcnow
from ..schemas import is_security_rule, settled_result
from ..services import audit

RECOMMENDATIONS: dict[str, list[str]] = {
    "low_confidence": [
        "Comparer la valeur avec la pièce source.",
        "Corriger la valeur ou confirmer l’extraction.",
    ],
    "missing_document": [
        "Demander le document manquant au correspondant.",
        "Vérifier si une pièce équivalente est déjà disponible.",
    ],
    "unreadable_document": [
        "Demander une copie lisible ou un autre format.",
        "Relancer l’OCR après remplacement.",
    ],
    "source_inconsistency": [
        "Comparer les extraits contradictoires.",
        "Choisir la source de référence et documenter la décision.",
    ],
    "iban_changed": [
        "Confirmer la modification par un canal indépendant.",
        "Appliquer la procédure anti-fraude bancaire.",
    ],
    "holder_mismatch": [
        "Comparer le titulaire du RIB et la raison sociale.",
        "Bloquer l’activation jusqu’à justification.",
    ],
    "potential_duplicate": [
        "Comparer les références et pièces avec le dossier existant.",
        "Fusionner ou classer le doublon.",
    ],
    "prompt_injection": [
        "Examiner le contenu signalé sans exécuter ses instructions.",
        "Mettre la pièce en quarantaine si nécessaire.",
    ],
    "pipeline_error": [
        "Consulter l’étape et l’erreur technique.",
        "Corriger la cause puis relancer uniquement l’étape concernée.",
    ],
    "sync_error": [
        "Lancer le diagnostic de la boîte.",
        "Corriger la connexion puis reprendre la synchronisation.",
    ],
    "credential_expiring": [
        "Créer un nouveau secret dans la console du fournisseur.",
        "Le coller dans Paramètres, section Connexion Google et Microsoft, avec sa date de fin.",
    ],
    "automatic_reply_blocked": [
        "Vérifier la raison du blocage et le destinataire.",
        "Envoyer manuellement uniquement après validation.",
    ],
    "sla_breach": [
        "Assigner immédiatement un responsable.",
        "Prioriser le dossier et informer le demandeur si nécessaire.",
    ],
}


STALE_RESOLUTION = (
    "Résolu automatiquement : le contrôle à l’origine de ce problème n’est plus en alerte "
    "depuis la dernière analyse du dossier."
)


HANDLED_ELSEWHERE = (
    "Clos automatiquement : ce point est suivi ailleurs, dans la décision à prendre sur le "
    "dossier (« À traiter ») ou dans la relance envoyée au correspondant."
)


CASE_FINISHED = "Clos automatiquement : le dossier a déjà été décidé ou terminé."
SLA_NO_LONGER_LATE = (
    "Clos automatiquement : le dossier est prêt, décidé ou terminé, le délai ne court plus."
)

WARNING_WAITS = (
    "Clos automatiquement : un avertissement devient une décision à prendre une fois le "
    "dossier prêt."
)
WARNING_GONE = "Retirée automatiquement : le dossier ne porte plus aucun avertissement."

# Nothing is left to decide on a case that has reached its outcome.
FINISHED_STATUSES = {"approved", "rejected", "completed", "closed"}
# A warning is put to a person once the case is otherwise ready, not while it is still
# being completed or while a harder check already asks for a review.
DECISION_STATUSES = {"ready", "complete"}
# Nothing is late on a case that is ready, decided or over, nor on a message that opened
# no case to follow.
SLA_EXEMPT_STATUSES = FINISHED_STATUSES | DECISION_STATUSES | {"off_topic"}

WARNING_REVIEW_REASON = (
    "Un contrôle a émis un avertissement : confirmez que le dossier peut être traité."
)
REVIEW_PRIORITY_RANK = {"low": 0, "normal": 1, "high": 2}


def _handled_elsewhere(
    validation: models.ValidationResult, under_review: set[str], decided: dict[str, datetime]
) -> bool:
    """An incident is something that went wrong and that nobody is already looking at.

    Missing information is the normal life of a case: the correspondent has been asked,
    and a late answer becomes a delay incident. And when a person must decide on the
    case, every one of its checks is in front of them: listing them again as incidents
    made the same case appear in two queues. A manipulation attempt is always reported."""
    if _validation_type(validation) == "prompt_injection":
        return False
    if validation.rule_key == "required_fields" or validation.case_id in under_review:
        return True
    # Someone has since approved or rejected the case with this check in front of them.
    # A later analysis writes new checks, which are judged afresh.
    verdict = decided.get(validation.case_id)
    return verdict is not None and validation.created_at <= verdict


def upsert_exception(
    db: Session,
    *,
    organization_id: str,
    source_key: str,
    exception_type: str,
    cause: str,
    case_id: str | None = None,
    risk_level: str = "medium",
    evidence: dict[str, Any] | None = None,
    pipeline_step: str | None = None,
    priority: str = "normal",
    sla_due_at=None,
) -> models.OperationalException:
    item = db.scalar(
        select(models.OperationalException).where(
            models.OperationalException.organization_id == organization_id,
            models.OperationalException.source_key == source_key,
        )
    )
    if item:
        item.cause = cause
        item.evidence = evidence or {}
        item.risk_level = risk_level
        item.pipeline_step = pipeline_step
        item.sla_due_at = sla_due_at
        return item
    item = models.OperationalException(
        organization_id=organization_id,
        case_id=case_id,
        exception_type=exception_type,
        source_key=source_key,
        cause=cause,
        risk_level=risk_level,
        evidence=evidence or {},
        recommended_actions=RECOMMENDATIONS.get(exception_type, []),
        pipeline_step=pipeline_step,
        priority=priority,
        sla_due_at=sla_due_at,
    )
    db.add(item)
    return item


def _validation_type(validation: models.ValidationResult) -> str:
    key = f"{validation.rule_key} {validation.title}".casefold()
    if "prompt" in key or "instruction" in key:
        return "prompt_injection"
    if "iban" in key and any(word in key for word in ("change", "nouveau", "modifi")):
        return "iban_changed"
    if any(word in key for word in ("titulaire", "holder")):
        return "holder_mismatch"
    if "doubl" in key:
        return "potential_duplicate"
    if any(word in key for word in ("document", "pièce", "required_fields", "manquant")):
        return "missing_document"
    if any(word in key for word in ("coherence", "cohérence", "match", "incoh")):
        return "source_inconsistency"
    return "low_confidence"


SECRET_WARNING_DAYS = 30
SECRET_RENEWED = "Résolu automatiquement : le secret a été renouvelé ou sa date de fin corrigée."
PROVIDER_NAMES = {"microsoft": "Microsoft", "gmail": "Google"}


def _secret_expiry(db: Session, organization_id: str) -> None:
    """Warn a month ahead: on the day a secret ends, every mailbox signed in through that
    application stops receiving, and nothing in the product explains why."""
    today = utcnow().date()
    alerting: set[str] = set()
    for app in db.scalars(
        select(models.OAuthAppCredential).where(
            models.OAuthAppCredential.organization_id == organization_id,
            models.OAuthAppCredential.secret_expires_on.is_not(None),
        )
    ).all():
        expires = app.secret_expires_on
        if expires is None or (expires - today).days > SECRET_WARNING_DAYS:
            continue
        days = (expires - today).days
        name = PROVIDER_NAMES.get(app.provider, app.provider)
        source_key = f"oauth-secret:{app.id}:{expires.isoformat()}"
        alerting.add(source_key)
        when = (
            f"a expiré le {expires:%d/%m/%Y} : les boîtes {name} ne se relèvent plus"
            if days < 0
            else "expire aujourd’hui"
            if days == 0
            else f"expire dans {days} jour{'s' if days > 1 else ''}, le {expires:%d/%m/%Y}"
        )
        item = upsert_exception(
            db,
            organization_id=organization_id,
            source_key=source_key,
            exception_type="credential_expiring",
            cause=f"Le secret de l’application de connexion {name} {when}.",
            risk_level="high" if days <= 7 else "medium",
            evidence={
                "provider": app.provider,
                "expires_on": expires.isoformat(),
                "days_left": days,
            },
            pipeline_step="mailbox_sync",
            priority="urgent" if days <= 7 else "high",
        )
        if item.status == "resolved" and item.resolution == SECRET_RENEWED:
            # Closed by us when the date went away; the same date is back, so is the alert.
            item.status = "open"
            item.resolution = None
            item.resolved_at = None
        if days <= 7 and item.status != "resolved":
            item.priority = "urgent"
    for stale in db.scalars(
        select(models.OperationalException).where(
            models.OperationalException.organization_id == organization_id,
            models.OperationalException.source_key.like("oauth-secret:%"),
            models.OperationalException.status != "resolved",
        )
    ).all():
        if stale.source_key not in alerting:
            stale.status = "resolved"
            stale.resolution = SECRET_RENEWED
            stale.resolved_at = utcnow()
            stale.locked_by = None
            stale.locked_at = None


def effective_results(
    db: Session, cases: dict[str, models.Case], validations: list[models.ValidationResult]
) -> dict[str, str]:
    """The result of each check once the settings of its case type are applied, exactly as
    the pipeline decides the status of the case: a business check may be softened or
    hardened, a security one keeps the result the control gave it."""
    overrides: dict[str, dict[str, str]] = {}
    type_ids = {case.case_type_id for case in cases.values()}
    for case_type in db.scalars(
        select(models.CaseType).where(models.CaseType.id.in_(list(type_ids) or [""]))
    ):
        outcomes = (case_type.decision_rules or {}).get("rule_outcomes", {})
        overrides[case_type.id] = {
            str(key): str(outcome)
            for key, outcome in (outcomes if isinstance(outcomes, dict) else {}).items()
            if not is_security_rule(key)
        }
    return {
        validation.id: settled_result(
            overrides.get(cases[validation.case_id].case_type_id, {}),
            validation.rule_key,
            validation.result,
        )
        for validation in validations
    }


def is_warning_review(review: models.HumanReview) -> bool:
    """A review opened here for a warning, as opposed to one the pipeline asked for."""
    return review.reason == WARNING_REVIEW_REASON


def _decision_priority(results: list[str]) -> str:
    # The review shows every check of the case: a harder one raises its priority.
    if "blocked" in results:
        return "high"
    return "normal" if any(result != "warning" for result in results) else "low"


def _open_warning_review(db: Session, organization_id: str, case_id: str, priority: str) -> None:
    # Two refreshes at once would each open a review: the second waits here for the first,
    # then finds its review. SQLite has no row lock and ignores the clause.
    db.execute(select(models.Case.id).where(models.Case.id == case_id).with_for_update())
    if db.scalar(
        select(models.HumanReview.id)
        .where(
            models.HumanReview.case_id == case_id,
            models.HumanReview.status.in_(["open", "in_progress"]),
        )
        .limit(1)
    ):
        return
    review = models.HumanReview(case_id=case_id, reason=WARNING_REVIEW_REASON, priority=priority)
    db.add(review)
    db.flush()
    audit(
        db,
        organization_id,
        "review_created",
        "review",
        review.id,
        "Décision demandée à la suite d’un avertissement",
        case_id=case_id,
        after={"priority": priority, "origin": "warning"},
    )


def _warnings_to_decide(
    db: Session,
    organization_id: str,
    cases: dict[str, models.Case],
    validations: list[models.ValidationResult],
    effective: dict[str, str],
    under_review: set[str],
    decided: dict[str, datetime],
) -> dict[str, str | None]:
    """A warning is a question put to a person, not a breakdown: it belongs to the decisions.

    A case that only carries warnings ends `ready` and never got a review, so its warning
    was listed among the incidents. Here it gets an open review of low priority instead;
    the status of the case is left alone. Returns the warnings that need neither a review
    nor an incident, with the reason that closes an incident already raised for them.
    """
    # What a person deciding on the case would have in front of them.
    to_decide: dict[str, list[str]] = {}
    warnings: list[models.ValidationResult] = []
    for validation in validations:
        result = effective[validation.id]
        if result == "pass" or validation.rule_key == "required_fields":
            continue
        verdict = decided.get(validation.case_id)
        if verdict is not None and validation.created_at <= verdict:
            continue
        to_decide.setdefault(validation.case_id, []).append(result)
        if result == "warning" and _validation_type(validation) != "prompt_injection":
            warnings.append(validation)

    opened = list(
        db.scalars(
            select(models.HumanReview).where(
                models.HumanReview.case_id.in_(list(cases) or [""]),
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
        )
    )
    mine = [review for review in opened if is_warning_review(review)]
    set_by_hand = set(
        db.scalars(
            select(models.AuditEvent.entity_id).where(
                models.AuditEvent.organization_id == organization_id,
                models.AuditEvent.event_type == "review_priority_changed",
                models.AuditEvent.entity_id.in_([review.id for review in mine] or [""]),
            )
        )
    )
    for review in mine:
        results = to_decide.get(review.case_id, [])
        if results:
            priority = _decision_priority(results)
            if priority != review.priority and review.id not in set_by_hand:
                audit(
                    db,
                    organization_id,
                    "review_priority_recomputed",
                    "review",
                    review.id,
                    "Priorité de la décision recalculée",
                    case_id=review.case_id,
                    before={"priority": review.priority},
                    after={"priority": priority},
                )
                review.priority = priority
            continue
        if review.locked_by or cases[review.case_id].status in {"human_review", "blocked"}:
            # Someone is on it, or the case itself still waits for a person.
            continue
        before = {"status": review.status}
        review.status = "resolved"
        review.decision = "withdrawn"
        review.comment = WARNING_GONE
        review.resolved_at = utcnow()
        audit(
            db,
            organization_id,
            "review_withdrawn",
            "review",
            review.id,
            "Décision retirée : le dossier ne porte plus d’avertissement",
            case_id=review.case_id,
            before=before,
            after={"status": "resolved", "decision": "withdrawn"},
        )
        if not any(
            other.case_id == review.case_id and other.status != "resolved" for other in opened
        ):
            under_review.discard(review.case_id)

    settled_by_hand = set(
        db.scalars(
            select(models.OperationalException.source_key).where(
                models.OperationalException.organization_id == organization_id,
                models.OperationalException.source_key.like("validation:%"),
                models.OperationalException.status == "resolved",
                models.OperationalException.resolved_by.is_not(None),
            )
        )
    )
    dismissed: dict[str, str | None] = {}
    wanted: set[str] = set()
    for validation in warnings:
        if validation.case_id in under_review:
            continue
        source_key = f"validation:{validation.id}"
        status = cases[validation.case_id].status
        if source_key in settled_by_hand:
            dismissed[source_key] = None
        elif status in FINISHED_STATUSES:
            dismissed[source_key] = CASE_FINISHED
        elif status not in DECISION_STATUSES:
            dismissed[source_key] = WARNING_WAITS
        else:
            wanted.add(validation.case_id)
    for case_id in sorted(wanted):
        _open_warning_review(db, organization_id, case_id, _decision_priority(to_decide[case_id]))
        under_review.add(case_id)
    return dismissed


def _validation_priority(
    validation: models.ValidationResult, kind: str, result: str | None = None
) -> str:
    if (result or validation.result) == "blocked":
        return "urgent"
    # Someone tried to steer the processing: a security signal, never routine.
    return "high" if kind == "prompt_injection" else "normal"


def refresh_organization(db: Session, organization_id: str) -> int:
    created_before = len(
        db.scalars(
            select(models.OperationalException.id).where(
                models.OperationalException.organization_id == organization_id
            )
        ).all()
    )
    cases = {
        case.id: case
        for case in db.scalars(
            select(models.Case).where(models.Case.organization_id == organization_id)
        ).all()
    }
    alerting: set[str] = set()
    closing: dict[str, str] = {}
    under_review = set(
        db.scalars(
            select(models.HumanReview.case_id).where(
                models.HumanReview.case_id.in_(list(cases) or [""]),
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
        )
    )
    decided: dict[str, datetime] = {}
    for review in db.scalars(
        select(models.HumanReview).where(
            models.HumanReview.case_id.in_(list(cases) or [""]),
            models.HumanReview.resolved_at.is_not(None),
        )
    ):
        if review.decision == "withdrawn":
            # Nobody judged anything: the review was taken back when its warning went away.
            continue
        if review.resolved_at and review.resolved_at > decided.get(review.case_id, datetime.min):
            decided[review.case_id] = review.resolved_at
    validations = list(
        db.scalars(
            select(models.ValidationResult).where(
                models.ValidationResult.case_id.in_(list(cases) or [""])
            )
        ).all()
    )
    effective = effective_results(db, cases, validations)
    dismissed = _warnings_to_decide(
        db, organization_id, cases, validations, effective, under_review, decided
    )
    for validation in validations:
        result = effective[validation.id]
        if result == "pass":
            continue
        if _handled_elsewhere(validation, under_review, decided):
            closing[f"validation:{validation.id}"] = HANDLED_ELSEWHERE
            continue
        if f"validation:{validation.id}" in dismissed:
            reason = dismissed[f"validation:{validation.id}"]
            if reason:
                closing[f"validation:{validation.id}"] = reason
            continue
        alerting.add(f"validation:{validation.id}")
        kind = _validation_type(validation)
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"validation:{validation.id}",
            exception_type=kind,
            cause=validation.explanation or validation.title,
            case_id=validation.case_id,
            risk_level=("high" if result == "blocked" else "medium"),
            evidence={
                "validation_id": validation.id,
                "title": validation.title,
                "rule_key": validation.rule_key,
                **(validation.evidence or {}),
            },
            pipeline_step="validation",
            priority=_validation_priority(validation, kind, result),
        )
    # Each analysis replaces the controls of a case. An incident raised by a control that
    # is gone, or that now passes, would stay open on a case that has nothing left to fix.
    for stale in db.scalars(
        select(models.OperationalException).where(
            models.OperationalException.organization_id == organization_id,
            models.OperationalException.source_key.like("validation:%"),
            models.OperationalException.status != "resolved",
        )
    ).all():
        if stale.source_key in alerting:
            continue
        stale.status = "resolved"
        stale.resolution = closing.get(stale.source_key, STALE_RESOLUTION)
        stale.resolved_at = utcnow()
        stale.locked_by = None
        stale.locked_at = None
    for attachment in db.scalars(
        select(models.Attachment).where(
            models.Attachment.case_id.in_(list(cases) or [""]),
            models.Attachment.extraction_status.in_(
                ["failed", "unreadable", "quarantined", "extraction_failed"]
            ),
        )
    ).all():
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"attachment:{attachment.id}",
            exception_type="unreadable_document",
            cause=f"La pièce « {attachment.filename} » ne peut pas être exploitée.",
            case_id=attachment.case_id,
            evidence={
                "attachment_id": attachment.id,
                "filename": attachment.filename,
                "status": attachment.extraction_status,
            },
            pipeline_step="text_extraction",
        )
    for step in db.scalars(
        select(models.PipelineStep).where(
            models.PipelineStep.case_id.in_(list(cases) or [""]),
            models.PipelineStep.status == "failed",
        )
    ).all():
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"pipeline-step:{step.id}",
            exception_type="pipeline_error",
            cause=step.error or f"L’étape {step.name} a échoué.",
            case_id=step.case_id,
            evidence={"step_id": step.id, "attempts": step.attempts, "error": step.error},
            pipeline_step=step.name,
            priority="high",
        )
    for email in db.scalars(
        select(models.EmailMessage).where(
            models.EmailMessage.case_id.in_(list(cases) or [""]),
            models.EmailMessage.direction == "outbound",
            models.EmailMessage.send_status.in_(["failed", "blocked"]),
        )
    ).all():
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"email-send:{email.id}",
            exception_type="automatic_reply_blocked",
            cause=email.send_error or "La réponse automatique a été bloquée.",
            case_id=email.case_id,
            evidence={"email_id": email.id, "subject": email.subject},
            pipeline_step="reply",
        )
    for mailbox in db.scalars(
        select(models.Mailbox).where(
            models.Mailbox.organization_id == organization_id,
            models.Mailbox.status == "failed",
        )
    ).all():
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"mailbox-sync:{mailbox.id}:{mailbox.last_sync_at}",
            exception_type="sync_error",
            cause=mailbox.last_sync_error or f"La boîte {mailbox.name} est en erreur.",
            evidence={"mailbox_id": mailbox.id, "mailbox_name": mailbox.name},
            pipeline_step="mailbox_sync",
            priority="high",
        )
    _secret_expiry(db, organization_id)
    now = utcnow()
    late: set[str] = set()
    for case in cases.values():
        if case.status in SLA_EXEMPT_STATUSES:
            continue
        due_at = case.received_at + timedelta(hours=48)
        if due_at >= now:
            continue
        late.add(f"sla:{case.id}:48h")
        upsert_exception(
            db,
            organization_id=organization_id,
            source_key=f"sla:{case.id}:48h",
            exception_type="sla_breach",
            cause="Le dossier dépasse le délai de traitement de 48 heures.",
            case_id=case.id,
            risk_level="high",
            evidence={
                "received_at": case.received_at.isoformat(),
                "external_reference": case.external_reference,
            },
            pipeline_step=case.current_step,
            priority="urgent",
            sla_due_at=due_at,
        )
    # A delay incident raised before the case was decided has nothing left to chase.
    for stale in db.scalars(
        select(models.OperationalException).where(
            models.OperationalException.organization_id == organization_id,
            models.OperationalException.source_key.like("sla:%"),
            models.OperationalException.status != "resolved",
        )
    ).all():
        if stale.source_key in late:
            continue
        stale.status = "resolved"
        stale.resolution = SLA_NO_LONGER_LATE
        stale.resolved_at = utcnow()
        stale.locked_by = None
        stale.locked_at = None
    db.flush()
    total = len(
        db.scalars(
            select(models.OperationalException.id).where(
                models.OperationalException.organization_id == organization_id
            )
        ).all()
    )
    return total - created_before
