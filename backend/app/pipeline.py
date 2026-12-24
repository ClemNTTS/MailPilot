from collections.abc import Sequence
from typing import Callable
import logging
import time

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ai_config, handover, models, off_topic, routing
from .ai import extraction_provider
from .coherence import bank_field as find_bank_field
from .coherence import holder_threshold, identity_field, name_similarity
from .database import settings, utcnow
from .document_text import extract_detailed
from .file_security import ClamAVScanner, inspect_file
from .classification import classify_document
from .llm import structured_chat
from .procedure_conclusions import conclude
from .rag import hybrid_search
from .schemas import LLMExtraction, is_security_rule, settled_result
from .services import audit, ensure_safe_document, normalize_iban, validate_case
from .storage import get

logger = logging.getLogger(__name__)

PIPELINE_STEPS = [
    "ingestion",
    "security",
    "antivirus",
    "text_extraction",
    "classification",
    "structured_extraction",
    "normalization",
    "validation",
    "completeness",
    "decision",
    "automatic_response",
    "rag",
    "review",
    "indexing",
]


def create_execution(
    db: Session,
    case: models.Case,
    trigger: str = "automatic",
    requested_by: str | None = None,
    steps: list[str] | None = None,
    correlation_id: str | None = None,
) -> models.PipelineExecution:
    selected = steps or PIPELINE_STEPS
    unknown = set(selected) - set(PIPELINE_STEPS)
    if unknown:
        raise ValueError(f"Étape inconnue : {', '.join(sorted(unknown))}")
    execution = models.PipelineExecution(
        case_id=case.id,
        status="queued",
        trigger=trigger,
        requested_by=requested_by,
        requested_steps=selected,
        correlation_id=correlation_id,
    )
    db.add(execution)
    db.flush()
    for name in selected:
        db.add(
            models.PipelineStep(
                execution_id=execution.id,
                case_id=case.id,
                name=name,
                status="queued",
                idempotency_key=f"{execution.id}:{name}",
            )
        )
    db.commit()
    return execution


# Reading, checking or answering a message with the fields of a type nobody chose would
# be a guess: these steps wait for the choice.
UNCHOSEN = {"_status": "skipped", "reason": "Type de dossier à choisir par une personne"}


def _case_text(db: Session, case: models.Case) -> str:
    emails = db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.case_id == case.id)
    ).all()
    attachments = db.scalars(
        select(models.Attachment).where(models.Attachment.case_id == case.id)
    ).all()
    return "\n".join(
        [email.body_text for email in emails]
        + [attachment.extracted_text or "" for attachment in attachments]
    )


def _mistral(text: str, fields: Sequence[models.FieldDefinition]) -> tuple[LLMExtraction, dict]:
    schema = {
        field.key: {"description": field.description, "type": field.field_type} for field in fields
    }
    if find_bank_field(fields):
        schema["account_holder"] = {
            "description": "Titulaire exact du compte indiqué sur le RIB, distinct de la raison sociale",
            "type": "text",
        }
    return extraction_provider().extract(text, schema)


def _ingestion(db: Session, case: models.Case, context: dict) -> dict:
    count = db.scalar(
        select(models.EmailMessage)
        .where(models.EmailMessage.case_id == case.id)
        .with_only_columns(models.EmailMessage.id)
        .limit(1)
    )
    if not count:
        raise ValueError("Aucun e-mail dans le dossier")
    return {"email_present": True}


def _record_prompt_injection(db: Session, case: models.Case, text: str) -> bool:
    detected = ensure_safe_document(text)
    db.query(models.ValidationResult).filter_by(
        case_id=case.id, rule_key="security:prompt_injection"
    ).delete()
    if not detected:
        return False
    db.add(
        models.ValidationResult(
            case_id=case.id,
            validation_type="content_security",
            rule_key="security:prompt_injection",
            result="warning",
            severity="warning",
            confidence=1,
            title="Instruction malveillante détectée",
            explanation="Le contenu comporte une tentative d’influencer le traitement. Elle a été ignorée et le document reste traité comme une donnée non fiable.",
            evidence={"patterns_checked": True, "content_used_as_instruction": False},
        )
    )
    existing = db.scalar(
        select(models.AuditEvent).where(
            models.AuditEvent.case_id == case.id,
            models.AuditEvent.event_type == "prompt_injection_detected",
        )
    )
    if not existing:
        audit(
            db,
            case.organization_id,
            "prompt_injection_detected",
            "case",
            case.id,
            "Tentative d’instruction malveillante détectée et ignorée",
            case_id=case.id,
            after={"content_used_as_instruction": False},
        )
    return True


def _security(db: Session, case: models.Case, context: dict) -> dict:
    text = _case_text(db, case)
    detected = _record_prompt_injection(db, case, text)
    attachments = db.scalars(
        select(models.Attachment).where(models.Attachment.case_id == case.id)
    ).all()
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == case.organization_id
        )
    )
    maximum = (org_settings.attachment_max_size_mb if org_settings else 15) * 1024 * 1024
    quarantined = 0
    for attachment in attachments:
        if attachment.extraction_status == "quarantined":
            quarantined += 1
            continue
        inspection = inspect_file(
            get(attachment.storage_key),
            attachment.filename,
            (attachment.metadata_ or {}).get("declared_mime", attachment.mime_type),
            maximum,
        )
        metadata = dict(attachment.metadata_ or {})
        metadata.update(
            {"security_reason": inspection.reason, "detected_mime": inspection.detected_mime}
        )
        attachment.metadata_ = metadata
        attachment.filename = inspection.filename
        attachment.mime_type = inspection.detected_mime
        if inspection.status != "accepted":
            attachment.extraction_status = "quarantined"
            quarantined += 1
    return {
        "prompt_injection_detected": detected,
        "treat_content_as_untrusted": True,
        "attachments_checked": len(attachments),
        "quarantined": quarantined,
    }


def _antivirus(db: Session, case: models.Case, context: dict) -> dict:
    candidates = db.scalars(
        select(models.Attachment).where(
            models.Attachment.case_id == case.id,
            models.Attachment.extraction_status != "quarantined",
        )
    ).all()
    attachments = [
        item for item in candidates if (item.metadata_ or {}).get("antivirus_status") != "clean"
    ]
    if not settings.clamav_enabled:
        return {
            "_status": "skipped",
            "reason": "Antivirus non activé dans ce profil Docker",
            "eligible_files": len(attachments),
        }
    scanner = ClamAVScanner(settings.clamav_host, settings.clamav_port)
    clean = 0
    infected = 0
    for attachment in attachments:
        result = scanner.scan(get(attachment.storage_key))
        metadata = dict(attachment.metadata_ or {})
        metadata["antivirus_status"] = result.status
        if result.signature:
            metadata["antivirus_signature"] = result.signature
        if result.detail:
            metadata["antivirus_detail"] = result.detail
        attachment.metadata_ = metadata
        if result.status == "clean":
            if attachment.extraction_status == "accepted":
                attachment.extraction_status = "scan_clean"
            clean += 1
        elif result.status == "infected":
            attachment.extraction_status = "quarantined"
            infected += 1
        else:
            attachment.extraction_status = "quarantined"
            raise RuntimeError(f"Analyse antivirus indisponible pour {attachment.filename}")
    if infected:
        db.add(
            models.ValidationResult(
                case_id=case.id,
                validation_type="file_security",
                rule_key="malware_detected",
                result="blocked",
                severity="critical",
                confidence=1,
                title="Fichier malveillant détecté",
                explanation="Une pièce jointe a été isolée par l’antivirus.",
                evidence={"infected_files": infected},
            )
        )
        case.status = "blocked"
        case.risk_level = "high"
    return {"scanned": len(attachments), "clean": clean, "infected": infected}


def _text_extraction(db: Session, case: models.Case, context: dict) -> dict:
    attachments = db.scalars(
        select(models.Attachment).where(
            models.Attachment.case_id == case.id,
            models.Attachment.extraction_status.in_(
                ["accepted", "scan_clean", "completed", "empty"]
            ),
        )
    ).all()
    processed = 0
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == case.organization_id
        )
    )
    for attachment in attachments:
        if not attachment.extracted_text or not (attachment.metadata_ or {}).get("page_texts"):
            attachment.extracted_text, attachment.page_count, page_texts = extract_detailed(
                get(attachment.storage_key),
                attachment.mime_type,
                attachment.filename,
                ocr_enabled=org_settings.ocr_enabled if org_settings else True,
                ocr_languages=org_settings.ocr_languages if org_settings else "fra+eng",
            )
            metadata = dict(attachment.metadata_ or {})
            metadata["page_texts"] = page_texts
            attachment.metadata_ = metadata
            attachment.extraction_status = "completed" if attachment.extracted_text else "empty"
            processed += 1
    combined_text = _case_text(db, case)
    detected = _record_prompt_injection(db, case, combined_text)
    return {
        "attachments": len(attachments),
        "extracted_now": processed,
        "characters": len(combined_text),
        "prompt_injection_detected": detected,
    }


def _classification(db: Session, case: models.Case, context: dict) -> dict:
    attachments = db.scalars(
        select(models.Attachment).where(models.Attachment.case_id == case.id)
    ).all()
    chat = structured_chat()
    methods: dict[str, int] = {}
    for attachment in attachments:
        result = classify_document(attachment.filename, attachment.extracted_text, chat)
        attachment.document_type = result.document_type
        attachment.metadata_ = {
            **(attachment.metadata_ or {}),
            "classification": result.as_metadata(),
        }
        methods[result.method] = methods.get(result.method, 0) + 1
    return {
        "documents": {attachment.filename: attachment.document_type for attachment in attachments},
        "methods": methods,
        # A mailbox that opens several case types: which one this conversation is.
        **routing.route(db, case, _case_text(db, case), chat),
    }


def _structured_extraction(db: Session, case: models.Case, context: dict) -> dict:
    if case.type_choice == routing.TO_CHOOSE:
        return dict(UNCHOSEN)
    text = _case_text(db, case)
    fields = db.scalars(
        select(models.FieldDefinition).where(
            models.FieldDefinition.case_type_id == case.case_type_id,
            models.FieldDefinition.is_active.is_(True),
        )
    ).all()
    result, metrics = _mistral(text, fields)
    by_key = {field.key: field for field in fields}
    attachments = db.scalars(
        select(models.Attachment).where(models.Attachment.case_id == case.id)
    ).all()
    emails = db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.case_id == case.id)
    ).all()
    account_holder = None
    for value in result.fields:
        if value.key == "account_holder" and value.found:
            account_holder = str(value.raw_value or value.normalized_value or "")
            continue
        if not value.found or value.key not in by_key:
            continue
        field = by_key[value.key]
        existing = db.scalar(
            select(models.ExtractedFieldValue).where(
                models.ExtractedFieldValue.case_id == case.id,
                models.ExtractedFieldValue.field_definition_id == field.id,
            )
        )
        if not existing:
            existing = models.ExtractedFieldValue(
                case_id=case.id,
                field_definition_id=field.id,
                source_type="combined",
                # The engine that actually answered: Gemini, a local model, Mistral…
                extraction_method=str(metrics.get("provider") or "ai")[:50],
            )
            db.add(existing)
        source_attachment = next(
            (
                attachment
                for attachment in attachments
                if value.source_excerpt
                and value.source_excerpt in (attachment.extracted_text or "")
            ),
            None,
        )
        source_email = next(
            (
                email
                for email in emails
                if value.source_excerpt and value.source_excerpt in (email.body_text or "")
            ),
            None,
        )
        allowed_documents = set(field.allowed_document_types or [])
        if (
            source_attachment
            and allowed_documents
            and source_attachment.document_type not in allowed_documents
        ):
            continue
        accepted = set(field.accepted_sources or [])
        source_kind = (
            "attachment" if source_attachment else "email_body" if source_email else "combined"
        )
        if (
            accepted
            and source_kind not in accepted
            and not (source_kind == "email_body" and "email" in accepted)
        ):
            continue
        page_texts = (
            (source_attachment.metadata_ or {}).get("page_texts", []) if source_attachment else []
        )
        source_page = next(
            (
                index
                for index, page_text in enumerate(page_texts, 1)
                if value.source_excerpt and value.source_excerpt in page_text
            ),
            None,
        )
        if source_page is None and source_attachment and source_attachment.page_count == 1:
            source_page = 1
        existing.raw_value = str(value.raw_value) if value.raw_value is not None else None
        existing.display_value = str(value.raw_value or value.normalized_value or "")
        existing.normalized_value = (
            value.normalized_value
            if isinstance(value.normalized_value, dict)
            else {"value": value.normalized_value}
        )
        existing.confidence = value.confidence
        existing.source_excerpt = value.source_excerpt
        existing.source_attachment_id = source_attachment.id if source_attachment else None
        existing.source_email_id = source_email.id if source_email else None
        existing.source_page = source_page
        existing.source_coordinates = None
        existing.source_type = source_kind
    return {**metrics, "account_holder": account_holder, "fields_returned": len(result.fields)}


def _normalization(db: Session, case: models.Case, context: dict) -> dict:
    rows = db.execute(
        select(models.ExtractedFieldValue, models.FieldDefinition)
        .join(
            models.FieldDefinition,
            models.FieldDefinition.id == models.ExtractedFieldValue.field_definition_id,
        )
        .where(models.ExtractedFieldValue.case_id == case.id)
    ).all()
    normalized = 0
    for value, field in rows:
        if field.field_type == "iban" and value.display_value:
            try:
                value.display_value = normalize_iban(value.display_value)
                value.normalized_value = {"iban": value.display_value}
                normalized += 1
            except ValueError:
                pass
    return {"normalized_values": normalized}


def _validation(db: Session, case: models.Case, context: dict) -> dict:
    if case.type_choice == routing.TO_CHOOSE:
        return dict(UNCHOSEN)
    missing = validate_case(db, case)
    fields = db.scalars(
        select(models.FieldDefinition).where(
            models.FieldDefinition.case_type_id == case.case_type_id,
            models.FieldDefinition.is_active.is_(True),
        )
    ).all()
    company_field = identity_field(fields)
    bank_field = find_bank_field(fields)
    account_holder = context.get("account_holder")
    db.query(models.ValidationResult).filter_by(
        case_id=case.id, rule_key="document_text_unreadable"
    ).delete()
    unreadable = db.scalars(
        select(models.Attachment).where(
            models.Attachment.case_id == case.id,
            models.Attachment.extraction_status.in_(["empty", "failed", "extraction_failed"]),
        )
    ).all()
    if unreadable:
        db.add(
            models.ValidationResult(
                case_id=case.id,
                validation_type="document_quality",
                rule_key="document_text_unreadable",
                result="human_review",
                severity="warning",
                confidence=0,
                title="Document illisible ou sans texte exploitable",
                explanation="Une ou plusieurs pièces jointes n’ont produit aucun texte fiable. Une vérification humaine est nécessaire.",
                evidence={
                    "attachments": [
                        {"id": item.id, "filename": item.filename, "status": item.extraction_status}
                        for item in unreadable
                    ]
                },
            )
        )
    if not account_holder:
        previous = db.scalar(
            select(models.PipelineStep)
            .where(
                models.PipelineStep.case_id == case.id,
                models.PipelineStep.name == "structured_extraction",
                models.PipelineStep.status == "completed",
            )
            .order_by(models.PipelineStep.finished_at.desc())
        )
        account_holder = (previous.metrics or {}).get("account_holder") if previous else None
    company_value = (
        db.scalar(
            select(models.ExtractedFieldValue).where(
                models.ExtractedFieldValue.case_id == case.id,
                models.ExtractedFieldValue.field_definition_id == company_field.id,
            )
        )
        if company_field
        else None
    )
    bank_value = (
        db.scalar(
            select(models.ExtractedFieldValue).where(
                models.ExtractedFieldValue.case_id == case.id,
                models.ExtractedFieldValue.field_definition_id == bank_field.id,
            )
        )
        if bank_field
        else None
    )
    db.query(models.ValidationResult).filter_by(
        case_id=case.id, rule_key="rib_holder_company_match"
    ).delete()
    if account_holder and company_value and bank_value and bank_field:
        score = name_similarity(company_value.display_value or "", account_holder)
        threshold = holder_threshold(bank_field)
        coherent = score >= threshold
        db.add(
            models.ValidationResult(
                case_id=case.id,
                field_definition_id=bank_field.id,
                validation_type="cross_field",
                rule_key="rib_holder_company_match",
                result="pass" if coherent else "human_review",
                severity="info" if coherent else "warning",
                confidence=score,
                title="Cohérence du titulaire du RIB",
                explanation="Le titulaire du compte correspond à l’identité du dossier."
                if coherent
                else f"Le titulaire « {account_holder} » ne correspond pas à l’identité « {company_value.display_value} ».",
                evidence={
                    "company_name": company_value.display_value,
                    "account_holder": account_holder,
                    "similarity": round(score, 3),
                    "threshold": threshold,
                    "attachment_id": bank_value.source_attachment_id,
                },
            )
        )
        if not coherent:
            bank_value.confidence = min(bank_value.confidence, 0.3)
            company_value.confidence = min(company_value.confidence, 0.45)
            case.status = "human_review"
            case.risk_level = "high"
    return {
        "missing": missing,
        "validation_count": len(
            db.scalars(
                select(models.ValidationResult).where(models.ValidationResult.case_id == case.id)
            ).all()
        ),
    }


def _completeness(db: Session, case: models.Case, context: dict) -> dict:
    if case.type_choice == routing.TO_CHOOSE:
        return dict(UNCHOSEN)
    missing = validate_case(db, case)
    return {"missing": missing, "score": case.completeness_score}


def _decision(db: Session, case: models.Case, context: dict) -> dict:
    results = db.scalars(
        select(models.ValidationResult).where(models.ValidationResult.case_id == case.id)
    ).all()
    case_type = db.get(models.CaseType, case.case_type_id)
    rules = case_type.decision_rules or {} if case_type else {}
    # A setting may soften a business check, never a security one: an infected file or a
    # manipulation attempt keeps the result the control gave it.
    overrides = {
        key: outcome
        for key, outcome in rules.get("rule_outcomes", {}).items()
        if not is_security_rule(key)
    }
    judged = [
        (result.rule_key, settled_result(overrides, result.rule_key, result.result))
        for result in results
    ]
    outcomes = [outcome for _, outcome in judged]
    # A warning on a business check is a question put to a person: the case is not said
    # complete, to the correspondent or to a connector, before someone has answered it.
    # A security warning is handled as a problem and does not hold the case.
    to_decide = any(
        outcome == "warning" and not is_security_rule(rule_key) for rule_key, outcome in judged
    )
    if any(result == "blocked" for result in outcomes):
        case.status = "blocked"
        case.risk_level = str(rules.get("blocked_risk", "high"))
    elif case.type_choice == routing.TO_CHOOSE:
        # Nothing is judged, asked or answered before a person has said which type it is.
        routing.ask_a_person(db, case)
        return {"status": case.status, "risk_level": case.risk_level, "case_type": "to_choose"}
    elif any(result == "human_review" for result in outcomes):
        case.status = "human_review"
        case.risk_level = str(rules.get("review_risk", "high"))
    elif off_topic.judge(db, case):
        # Nothing of what the case type asks for: no case to follow, nothing to ask. A
        # check that wants a person comes first: an unreadable scan holds no field either,
        # and is no reason to turn its sender away.
        case.status = off_topic.STATUS
        case.risk_level = "low"
    elif case.completeness_score >= float(rules.get("minimum_completeness", 100)) and to_decide:
        case.status = "human_review"
        case.risk_level = str(rules.get("warning_risk", "medium"))
    elif case.completeness_score >= float(rules.get("minimum_completeness", 100)):
        case.status = "ready"
        case.risk_level = (
            str(rules.get("warning_risk", "medium"))
            if any(result == "warning" for result in outcomes)
            else "low"
        )
    else:
        case.status = "incomplete"
    # Five e-mails and nobody looked: a person reads the conversation.
    handed_over = handover.settle(db, case)
    return {
        "status": case.status,
        "risk_level": case.risk_level,
        "decision_rules_applied": rules,
        "handed_over": handed_over,
    }


def _automatic_response(db: Session, case: models.Case, context: dict) -> dict:
    decided = (case.status, case.risk_level)
    missing = validate_case(db, case)
    if decided[0] in {"human_review", "blocked", off_topic.STATUS}:
        # The decision step has the last word: recounting what is missing must not turn a
        # case that waits for a person back into a complete one.
        case.status, case.risk_level = decided
    if not case.mailbox_id:
        return {"_status": "skipped", "reason": "Boîte absente"}
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == case.organization_id
        )
    )
    if org_settings and not org_settings.automatic_responses_enabled:
        return {
            "_status": "skipped",
            "reason": "Réponses automatiques désactivées pour l’organisation",
        }
    from .mail import send_missing_information

    mailbox = db.get(models.Mailbox, case.mailbox_id)
    if not mailbox or not mailbox.auto_reply_enabled:
        return {"_status": "skipped", "reason": "Réponses automatiques désactivées"}
    if case.type_choice == routing.TO_CHOOSE:
        return dict(UNCHOSEN)
    if handover.due(db, case):
        # Nothing more is written until a person has read the conversation.
        return {
            "_status": "skipped",
            "reason": "Cinq e-mails reçus sans intervention : en attente d’une relecture",
        }
    if case.status == off_topic.STATUS:
        return off_topic.tell(db, mailbox, case, resumed=bool(context.get("_resumed")))
    if not missing and case.status in {"human_review", "blocked"}:
        # Every document is there, but a check failed and someone has yet to decide:
        # telling the correspondent the case is complete would promise an outcome.
        return {"_status": "skipped", "reason": "Dossier en attente d’une décision humaine"}
    return send_missing_information(
        db,
        mailbox,
        case,
        missing,
        notification_type="incomplete" if missing else "complete",
        # Taken up after a dead worker, a message found written down and unconfirmed
        # is this step's own.
        resumed=bool(context.get("_resumed")),
    )


def _rag(db: Session, case: models.Case, context: dict) -> dict:
    db.query(models.ProcedureCitation).filter_by(case_id=case.id).delete()
    validations = db.scalars(
        select(models.ValidationResult)
        .where(
            models.ValidationResult.case_id == case.id,
            models.ValidationResult.result.in_(["warning", "human_review", "blocked"]),
        )
        .order_by(models.ValidationResult.created_at.desc())
        .limit(5)
    ).all()
    analyses = [
        (validation.rule_key, validation.title, validation.explanation)
        for validation in validations
    ]
    if not analyses:
        analyses = [
            (
                "case_analysis",
                "Analyse générale du dossier",
                f"Vérifier la conformité du dossier {case.title}.",
            )
        ]
    citation_count = 0
    sourced_conclusions = 0
    chat = structured_chat()
    methods: dict[str, int] = {}
    for conclusion_key, title, explanation in analyses:
        ranked = hybrid_search(
            db,
            case.organization_id,
            f"{title}. {explanation}. {_case_text(db, case)[:4000]}",
            limit=2,
        )
        conclusion = conclude(title, explanation, [hit.item.content for hit in ranked], chat)
        methods[conclusion.method] = methods.get(conclusion.method, 0) + 1
        if not conclusion.covered:
            db.add(
                models.ProcedureCitation(
                    case_id=case.id,
                    conclusion_key=conclusion_key,
                    conclusion=conclusion.text,
                    score=0,
                    status="insufficient_source",
                )
            )
            continue
        sourced_conclusions += 1
        # A generated conclusion cites the one passage it quotes; the template shows them all.
        cited = ranked if conclusion.source is None else [ranked[conclusion.source]]
        for result in cited:
            chunk = result.item
            db.add(
                models.ProcedureCitation(
                    case_id=case.id,
                    procedure_document_id=chunk.procedure_document_id,
                    procedure_chunk_id=chunk.id,
                    conclusion_key=conclusion_key,
                    conclusion=conclusion.text,
                    excerpt=conclusion.quote or chunk.content[:700],
                    page=chunk.page,
                    score=result.score,
                    status="cited",
                )
            )
            citation_count += 1
    return {
        "citations": citation_count,
        "conclusions": len(analyses),
        "sourced_conclusions": sourced_conclusions,
        "source_sufficient": sourced_conclusions == len(analyses),
        "methods": methods,
    }


def _review(db: Session, case: models.Case, context: dict) -> dict:
    if case.status not in {"human_review", "blocked"}:
        return {"_status": "skipped", "reason": "Aucune revue requise"}
    existing = db.scalar(
        select(models.HumanReview).where(
            models.HumanReview.case_id == case.id,
            models.HumanReview.status.in_(["open", "in_progress"]),
        )
    )
    if not existing:
        existing = models.HumanReview(
            case_id=case.id,
            reason="Une ou plusieurs validations nécessitent une décision humaine.",
            priority="high" if case.risk_level == "high" else "normal",
        )
        db.add(existing)
        db.flush()
    return {"review_id": existing.id, "priority": existing.priority}


def _indexing(db: Session, case: models.Case, context: dict) -> dict:
    messages = db.scalars(
        select(models.EmailMessage).where(models.EmailMessage.case_id == case.id)
    ).all()
    for message in messages:
        if message.processing_status not in {"sent", "failed"}:
            message.processing_status = "processed"
    return {"messages_indexed": len(messages)}


STAGE_HANDLERS: dict[str, Callable[[Session, models.Case, dict], dict]] = {
    "ingestion": _ingestion,
    "security": _security,
    "antivirus": _antivirus,
    "text_extraction": _text_extraction,
    "classification": _classification,
    "structured_extraction": _structured_extraction,
    "normalization": _normalization,
    "validation": _validation,
    "completeness": _completeness,
    "decision": _decision,
    "automatic_response": _automatic_response,
    "rag": _rag,
    "review": _review,
    "indexing": _indexing,
}


# A quota counted per minute, or an overloaded model, outlasts the few seconds a single
# call waits. The step is then put off instead of failing: one minute, five, fifteen.
# Only after that does the case fail and reach the incident centre.
RETRY_DELAYS = (60, 300, 900)


def retry_delay(error: BaseException, attempts: int) -> int | None:
    from .llm import passing_failure

    if attempts > len(RETRY_DELAYS) or not passing_failure(error):
        return None
    return RETRY_DELAYS[attempts - 1]


def waiting_delay(db: Session, execution: models.PipelineExecution) -> int:
    """Seconds before a put-off execution must be resumed."""
    step = db.scalar(
        select(models.PipelineStep).where(
            models.PipelineStep.execution_id == execution.id,
            models.PipelineStep.status == "waiting",
        )
    )
    return int((step.metrics or {}).get("retry_in_seconds", RETRY_DELAYS[0])) if step else 0


def superseded(db: Session, execution: models.PipelineExecution) -> bool:
    """A newer processing of the same case makes a put-off one pointless."""
    newer = db.scalar(
        select(models.PipelineExecution.id).where(
            models.PipelineExecution.case_id == execution.case_id,
            models.PipelineExecution.id != execution.id,
            # Only a put-off processing asks: another one started in the same clock tick
            # still came after the refusal that put this one off.
            models.PipelineExecution.created_at >= execution.created_at,
        )
    )
    if not newer:
        return False
    for step in db.scalars(
        select(models.PipelineStep).where(
            models.PipelineStep.execution_id == execution.id,
            models.PipelineStep.status.in_(["waiting", "queued"]),
        )
    ):
        step.status = "skipped"
        step.error = None
    execution.status = "skipped"
    execution.error = "Remplacé par un traitement plus récent du dossier."
    execution.finished_at = utcnow()
    db.commit()
    return True


def _raise_incidents(db: Session, organization_id: str) -> None:
    """Open the incidents of a case as soon as it is analysed.

    The periodic detection would find them too, minutes later: too late for a
    manipulation attempt. A failure here must never fail the analysis itself.
    """
    from .exceptions.service import refresh_organization

    try:
        refresh_organization(db, organization_id)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Incident detection failed after the analysis")


# A worker killed in the middle of a step gives its task back, and the step starts again.
# One that kills its worker every time (out of memory on a huge document) must not be
# handed round for ever: past this many starts it fails, and a person looks at it.
MAX_INTERRUPTIONS = 3


def run(
    db: Session, case: models.Case, execution: models.PipelineExecution
) -> models.PipelineExecution:
    """Run the pipeline with the AI engine chosen by the case's organization."""
    with ai_config.use(ai_config.for_case(db, case)):
        return _run(db, case, execution)


def _run(
    db: Session, case: models.Case, execution: models.PipelineExecution
) -> models.PipelineExecution:
    execution.status = "running"
    execution.started_at = execution.started_at or utcnow()
    db.commit()
    context: dict = {}
    for name in execution.requested_steps:
        step = db.scalar(
            select(models.PipelineStep).where(
                models.PipelineStep.execution_id == execution.id, models.PipelineStep.name == name
            )
        )
        if not step:
            continue
        if step.status in {"completed", "skipped"}:
            context.update(step.metrics or {})
            continue
        # Still marked as running when it starts: its worker died on it. Counted apart
        # from the attempts, which also count the waits for a busy AI engine.
        interruptions = 0
        if step.status == "running":
            interruptions = int((step.metrics or {}).get("interruptions", 0)) + 1
        context["_resumed"] = interruptions > 0
        if interruptions >= MAX_INTERRUPTIONS:
            step.status = "failed"
            step.error = (
                f"Traitement interrompu {interruptions} fois à cette étape : l’exécution "
                "s’arrête. Relancez-la depuis la fiche du dossier."
            )
            step.finished_at = utcnow()
            execution.status = "failed"
            execution.error = f"{name}: {step.error}"
            execution.finished_at = utcnow()
            from .integrations.service import queue_event

            queue_event(db, case, "case.exception")
            db.commit()
            return execution
        step.status = "running"
        step.attempts += 1
        step.started_at = utcnow()
        step.error = None
        step.metrics = {"interruptions": interruptions} if interruptions else {}
        case.current_step = name
        db.commit()
        started = time.perf_counter()
        try:
            metrics = STAGE_HANDLERS[name](db, case, context)
            context.pop("_resumed", None)
            requested_status = metrics.pop("_status", None)
            step.status = requested_status or "completed"
            step.ai_cost = float(metrics.get("estimated_cost", 0) or 0)
            step.metrics = {**metrics, "duration_ms": round((time.perf_counter() - started) * 1000)}
            context.update(metrics)
            step.finished_at = utcnow()
            db.commit()
        except Exception as exc:
            db.rollback()
            failed_step = db.scalar(
                select(models.PipelineStep).where(
                    models.PipelineStep.execution_id == execution.id,
                    models.PipelineStep.name == name,
                )
            )
            failed_execution = db.get(models.PipelineExecution, execution.id)
            if not failed_step or not failed_execution:
                raise RuntimeError("Exécution de pipeline introuvable après l’échec") from exc
            delay = retry_delay(exc, failed_step.attempts)
            if delay:
                failed_step.status = "waiting"
                failed_step.error = (
                    "Moteur d’IA momentanément indisponible ou saturé : nouvel essai "
                    f"automatique dans {delay // 60} min."
                )
                failed_step.metrics = {"retry_in_seconds": delay}
                failed_step.finished_at = utcnow()
                failed_execution.status = "waiting"
                failed_execution.error = None
                db.commit()
                return failed_execution
            failed_step.status = "failed"
            failed_step.error = str(exc)[:1000]
            failed_step.finished_at = utcnow()
            failed_execution.status = "failed"
            failed_execution.error = f"{name}: {str(exc)[:800]}"
            failed_execution.finished_at = utcnow()
            from .integrations.service import queue_event

            queue_event(db, case, "case.exception")
            db.commit()
            return failed_execution
    completed_execution = db.get(models.PipelineExecution, execution.id)
    if not completed_execution:
        raise RuntimeError("Exécution de pipeline introuvable")
    completed_execution.status = "completed"
    completed_execution.finished_at = utcnow()
    case.current_step = "completed"
    case.completed_at = utcnow() if case.status in {"ready", "approved", "completed"} else None
    from .integrations.service import queue_event

    if case.type_choice == routing.TO_CHOOSE:
        # Connectors are subscribed per case type: nothing is said under a type nobody chose.
        pass
    elif case.status in {"ready", "complete", "completed"}:
        queue_event(db, case, "case.completed")
    elif case.status in {"human_review", "blocked"}:
        queue_event(db, case, "case.exception")
    elif case.status == "incomplete":
        queue_event(db, case, "case.incomplete")
    db.commit()
    _raise_incidents(db, case.organization_id)
    return completed_execution
