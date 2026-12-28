import re
from datetime import UTC, datetime

from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models
from .database import utcnow
from .schemas import LLMExtraction

IBAN_RE = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$")
CASE_REFERENCE_RE = re.compile(r"\b[A-Z]{2,8}-\d{4}-\d{6}\b", re.I)


def normalize_iban(value: str) -> str:
    normalized = re.sub(r"\s+", "", value).upper()
    if not IBAN_RE.match(normalized):
        raise ValueError("Format IBAN invalide")
    numeric = "".join(
        str(int(character, 36)) if character.isalpha() else character
        for character in normalized[4:] + normalized[:4]
    )
    if int(numeric) % 97 != 1:
        raise ValueError("Checksum IBAN invalide")
    return normalized


def audit(
    db: Session,
    org_id: str,
    event: str,
    entity: str,
    entity_id: str,
    message: str,
    case_id: str | None = None,
    user_id: str | None = None,
    before: dict | None = None,
    after: dict | None = None,
) -> None:
    db.add(
        models.AuditEvent(
            organization_id=org_id,
            case_id=case_id,
            user_id=user_id,
            event_type=event,
            entity_type=entity,
            entity_id=entity_id,
            message=message,
            previous_value=before,
            new_value=after,
        )
    )


def open_review(
    db: Session, case: models.Case, reason: str, priority: str, origin: str
) -> models.HumanReview:
    """Ask a person for a decision, and say so on the review: its history is read from
    the journal, by review."""
    review = models.HumanReview(case_id=case.id, reason=reason, priority=priority)
    db.add(review)
    db.flush()
    audit(
        db,
        case.organization_id,
        "review_created",
        "review",
        review.id,
        # The reason is a whole sentence: the journal of the case shows this line alone.
        f"Décision demandée. {reason}",
        case_id=case.id,
        after={"priority": priority, "origin": origin, "reason": reason},
    )
    return review


def withdraw_review(
    db: Session,
    case: models.Case,
    review: models.HumanReview,
    why: str,
    user_id: str | None = None,
) -> None:
    """Take a request back because it no longer needs an answer, and say so on the review.
    `user_id` is the person whose act made it pointless, when there is one."""
    before = {"status": review.status}
    review.status = "resolved"
    review.decision = "withdrawn"
    review.comment = why
    review.resolved_at = utcnow()
    audit(
        db,
        case.organization_id,
        "review_withdrawn",
        "review",
        review.id,
        f"Décision retirée. {why}",
        case_id=case.id,
        user_id=user_id,
        before=before,
        after={"status": "resolved", "decision": "withdrawn"},
    )


def create_reference(db: Session, org_id: str, prefix: str = "SUP") -> str:
    year = datetime.now(UTC).year
    serial = db.query(models.Case).filter(models.Case.organization_id == org_id).count() + 1
    return f"{prefix}-{year}-{serial:06d}"


def _normalized_subject(subject: str) -> str:
    cleaned = re.sub(r"^(?:(?:re|fw|fwd)\s*:\s*)+", "", subject.casefold()).strip()
    return re.sub(r"\s+", " ", cleaned)


# Addresses on these domains belong to unrelated people; elsewhere a domain is a company.
SHARED_DOMAINS = {
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.fr", "live.com",
    "live.fr", "msn.com", "yahoo.com", "yahoo.fr", "icloud.com", "me.com", "orange.fr",
    "wanadoo.fr", "free.fr", "laposte.net", "sfr.fr", "gmx.fr", "gmx.com", "proton.me",
    "protonmail.com",
}  # fmt: skip


def _same_correspondent(known: str | None, sender: str) -> bool:
    """The same address, or a colleague: another address of the same company domain."""
    first, second = (known or "").strip().lower(), sender.strip().lower()
    if not first or not second:
        return False
    if first == second:
        return True
    domain = first.rsplit("@", 1)[-1]
    return domain not in SHARED_DOMAINS and domain == second.rsplit("@", 1)[-1]


def find_case_for_email(
    db: Session,
    org_id: str,
    thread: str | None,
    reply: str | None,
    references: str | None,
    sender: str,
    subject: str,
) -> models.Case | None:
    if thread:
        hit = db.scalar(
            select(models.Case).where(
                models.Case.organization_id == org_id, models.Case.email_thread_identifier == thread
            )
        )
        if hit:
            return hit
    related_ids = [item for item in [reply] + (references or "").split() if item]
    if related_ids:
        hit = db.scalar(
            select(models.Case)
            .join(models.EmailMessage)
            .where(
                models.Case.organization_id == org_id,
                models.EmailMessage.internet_message_id.in_(related_ids),
            )
        )
        if hit:
            return hit
    reference = CASE_REFERENCE_RE.search(subject)
    if reference:
        hit = db.scalar(
            select(models.Case).where(
                models.Case.organization_id == org_id,
                models.Case.external_reference == reference.group(0).upper(),
            )
        )
        # A reference is printed in every message we send and is easy to guess: on its
        # own it must not let a stranger write into somebody else's case.
        if hit and _same_correspondent(hit.sender_email, sender):
            return hit
    normalized = _normalized_subject(subject)
    candidates = db.scalars(
        select(models.Case)
        .where(models.Case.organization_id == org_id, models.Case.sender_email == sender)
        .order_by(models.Case.created_at.desc())
        .limit(50)
    ).all()
    return next(
        (
            candidate
            for candidate in candidates
            if _normalized_subject(candidate.title) == normalized
        ),
        None,
    )


def validate_case(db: Session, case: models.Case) -> list[str]:
    from .cross_fields import evaluate_cross_field
    from .validators import validate_value

    fields = db.scalars(
        select(models.FieldDefinition).where(
            models.FieldDefinition.case_type_id == case.case_type_id,
            models.FieldDefinition.is_active.is_(True),
        )
    ).all()
    values = {
        value.field_definition_id: value
        for value in db.scalars(
            select(models.ExtractedFieldValue).where(models.ExtractedFieldValue.case_id == case.id)
        ).all()
    }
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == case.organization_id
        )
    )
    high_threshold = org_settings.high_confidence_threshold if org_settings else 0.9
    review_threshold = org_settings.human_review_threshold if org_settings else 0.7
    required = [field for field in fields if field.required]
    present = sum(1 for field in required if field.id in values and values[field.id].display_value)
    case.completeness_score = 100 if not required else round(100 * present / len(required), 2)
    missing = [
        field.label
        for field in required
        if field.id not in values or not values[field.id].display_value
    ]
    db.query(models.ValidationResult).filter_by(
        case_id=case.id, rule_key="required_fields"
    ).delete()
    for field in fields:
        value = values.get(field.id)
        if not value or not value.display_value:
            continue
        outcome = validate_value(field.field_type, value.display_value, field.validation_rules)
        failure = str((field.validation_rules or {}).get("on_failure", "human_review"))
        result = (
            "pass"
            if outcome.valid
            else failure
            if failure in {"warning", "human_review", "blocked"}
            else "human_review"
        )
        explanation = outcome.explanation
        if outcome.valid and outcome.uncertain:
            # Nothing proves the value wrong, nothing proves it right: seen, not blocking.
            result = "warning"
        if outcome.valid and not value.manually_corrected and value.confidence < review_threshold:
            result = "human_review"
            explanation += f" Confiance insuffisante ({value.confidence:.0%}, seuil de revue {review_threshold:.0%})."
        elif (
            outcome.valid
            and not outcome.uncertain
            and not value.manually_corrected
            and value.confidence < high_threshold
        ):
            result = "warning"
            explanation += (
                f" Confiance modérée ({value.confidence:.0%}, seuil élevé {high_threshold:.0%})."
            )
        severity = "info" if result == "pass" else "critical" if result == "blocked" else "warning"
        if outcome.valid:
            value.normalized_value = {"value": outcome.normalized, **outcome.evidence}
            if not isinstance(outcome.normalized, (dict, list)):
                value.display_value = str(outcome.normalized)
            value.status = "verified" if value.status != "corrected" else value.status
        else:
            value.status = "invalid"
            value.confidence = min(value.confidence, 0.49)
        db.query(models.ValidationResult).filter_by(
            case_id=case.id, rule_key=f"format:{field.key}"
        ).delete()
        db.add(
            models.ValidationResult(
                case_id=case.id,
                field_definition_id=field.id,
                validation_type="format",
                rule_key=f"format:{field.key}",
                result=result,
                severity=severity,
                confidence=value.confidence,
                title=f"Contrôle {field.label}",
                explanation=explanation,
                evidence={
                    "value": value.display_value,
                    "field_type": field.field_type,
                    "confidence": value.confidence,
                    "high_confidence_threshold": high_threshold,
                    "human_review_threshold": review_threshold,
                    **outcome.evidence,
                },
            )
        )
    fields_by_key = {field.key: field for field in fields}
    checks: list[tuple[models.FieldDefinition, models.FieldDefinition, dict]] = []
    for field in fields:
        for rule in (field.validation_rules or {}).get("cross_checks", []):
            other = fields_by_key.get(str(rule.get("with", "")))
            if other:
                checks.append((field, other, rule))
    country_field = next(
        (
            field
            for field in fields
            if field.key.casefold() in {"country", "pays", "country_code", "declared_country"}
        ),
        None,
    )
    iban_field = next((field for field in fields if field.field_type == "iban"), None)
    if (
        country_field
        and iban_field
        and not any(
            left.id == country_field.id and right.id == iban_field.id for left, right, _ in checks
        )
    ):
        checks.append(
            (
                country_field,
                iban_field,
                {
                    "operator": "country_matches_iban",
                    "on_failure": "human_review",
                    "title": "Cohérence du pays de l’IBAN",
                },
            )
        )
    db.query(models.ValidationResult).filter(
        models.ValidationResult.case_id == case.id, models.ValidationResult.rule_key.like("cross:%")
    ).delete(synchronize_session=False)
    for left_field, right_field, rule in checks:
        left_value = values.get(left_field.id)
        right_value = values.get(right_field.id)
        if (
            not left_value
            or not left_value.display_value
            or not right_value
            or not right_value.display_value
        ):
            continue
        operator = str(rule.get("operator", "equals"))
        rule_key = f"cross:{left_field.key}:{operator}:{right_field.key}"
        evidence: dict[str, object]
        try:
            cross_outcome = evaluate_cross_field(
                operator,
                left_value.display_value,
                right_value.display_value,
                left_label=left_field.label,
                right_label=right_field.label,
            )
        except (ValueError, TypeError) as exc:
            outcome_result = "human_review"
            explanation = f"Contrôle de cohérence impossible : {exc}"
            evidence = {
                "operator": operator,
                "left_field": left_field.key,
                "right_field": right_field.key,
            }
        else:
            failure = str(rule.get("on_failure", "human_review"))
            outcome_result = (
                "pass"
                if cross_outcome.valid
                else failure
                if failure in {"warning", "human_review", "blocked"}
                else "human_review"
            )
            explanation = cross_outcome.explanation
            evidence = cross_outcome.evidence
        if outcome_result != "pass":
            left_value.confidence = min(left_value.confidence, 0.49)
            right_value.confidence = min(right_value.confidence, 0.49)
        db.add(
            models.ValidationResult(
                case_id=case.id,
                field_definition_id=left_field.id,
                validation_type="cross_field",
                rule_key=rule_key,
                result=outcome_result,
                severity="info"
                if outcome_result == "pass"
                else "critical"
                if outcome_result == "blocked"
                else "warning",
                confidence=1
                if outcome_result == "pass"
                else min(left_value.confidence, right_value.confidence),
                title=str(
                    rule.get("title") or f"Cohérence {left_field.label} / {right_field.label}"
                ),
                explanation=explanation,
                evidence=evidence,
            )
        )
    if missing:
        db.add(
            models.ValidationResult(
                case_id=case.id,
                validation_type="completeness",
                rule_key="required_fields",
                result="warning",
                severity="warning",
                title="Informations manquantes",
                explanation="Champs obligatoires manquants : " + ", ".join(missing),
                evidence={"missing": missing},
            )
        )
    db.flush()
    results = db.scalars(
        select(models.ValidationResult).where(models.ValidationResult.case_id == case.id)
    ).all()
    if any(result.result == "blocked" for result in results):
        case.status = "blocked"
        case.risk_level = "high"
    elif any(result.result == "human_review" for result in results):
        case.status = "human_review"
        case.risk_level = (
            "high" if any(result.severity == "critical" for result in results) else "medium"
        )
        if not db.scalar(
            select(models.HumanReview).where(
                models.HumanReview.case_id == case.id,
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
        ):
            open_review(
                db,
                case,
                "Une ou plusieurs valeurs nécessitent une vérification.",
                "high" if case.risk_level == "high" else "normal",
                "validation",
            )
    elif missing:
        case.status = "incomplete"
        case.risk_level = (
            "medium" if any(result.result == "warning" for result in results) else "low"
        )
    elif _warning_to_decide(db, case, results):
        # A warning on a business check is a question put to a person: the case is not
        # complete before someone has answered it.
        case.status = "human_review"
        case.risk_level = "medium"
        if not db.scalar(
            select(models.HumanReview).where(
                models.HumanReview.case_id == case.id,
                models.HumanReview.status.in_(["open", "in_progress"]),
            )
        ):
            open_review(
                db, case, "Un avertissement demande votre décision.", "normal", "validation"
            )
    else:
        case.status = "complete"
        case.risk_level = (
            "medium" if any(result.result == "warning" for result in results) else "low"
        )
    return missing


def _warning_to_decide(
    db: Session, case: models.Case, results: Sequence[models.ValidationResult]
) -> bool:
    """A business warning the case type has not softened and nobody has answered yet."""
    from .schemas import is_security_rule, settled_result

    case_type = db.get(models.CaseType, case.case_type_id)
    outcomes = (case_type.decision_rules or {}).get("rule_outcomes", {}) if case_type else {}
    pending = [
        result
        for result in results
        if not is_security_rule(result.rule_key)
        and settled_result(outcomes, result.rule_key, result.result) == "warning"
    ]
    if not pending:
        return False
    answered = db.scalar(
        select(func.max(models.HumanReview.resolved_at)).where(
            models.HumanReview.case_id == case.id,
            models.HumanReview.status == "resolved",
            models.HumanReview.decision.in_(["approved", "rejected"]),
        )
    )
    # A check written after the last decision is a new question.
    return answered is None or any(result.created_at > answered for result in pending)


def ensure_safe_document(text: str) -> bool:
    patterns = (
        r"ignore (?:all|any|the|previous)",
        r"ignorez?\s+(?:toutes?\s+)?(?:les\s+)?(?:règles|instructions)",
        r"system prompt",
        r"prompt système",
        r"instructions précédentes",
        r"act as (?:an?|the)",
    )
    return any(re.search(pattern, text, re.I) for pattern in patterns)


def parse_llm(payload: dict) -> LLMExtraction:
    return LLMExtraction.model_validate(payload)
