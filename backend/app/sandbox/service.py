from email.message import EmailMessage
import time
from typing import Any

from .. import models, schemas
from ..ai import DeterministicProvider, ExtractionProvider, real_provider
from ..case_type_preview import preview_email


class RealSandboxProviderUnavailable(RuntimeError):
    pass


DECISION_LABELS = {
    "complete": "dossier complet",
    "incomplete": "dossier incomplet",
    "human_review": "à valider par une personne",
}


def _raw_message(body: schemas.SandboxRunIn) -> bytes:
    if body.raw_eml:
        return body.raw_eml.encode("utf-8", errors="replace")
    message = EmailMessage()
    message["From"] = str(body.sender)
    message["To"] = "sandbox@mailpilot.local"
    message["Subject"] = body.subject
    message.set_content(body.body)
    for attachment in body.attachments:
        maintype, _, subtype = attachment.mime_type.partition("/")
        if maintype == "text":
            message.add_attachment(
                attachment.extracted_text,
                subtype=subtype or "plain",
                filename=attachment.filename,
            )
        else:
            # The JSON sandbox deliberately stores no binary file. Keeping the
            # supplied text as a text attachment makes the provenance explicit.
            message.add_attachment(
                attachment.extracted_text,
                subtype="plain",
                filename=f"{attachment.filename}.extracted.txt",
            )
    return message.as_bytes()


def simulate(
    body: schemas.SandboxRunIn,
    fields: list[models.FieldDefinition],
    *,
    maximum_attachment_bytes: int,
    ocr_enabled: bool,
    ocr_languages: str,
) -> dict[str, Any]:
    provider: ExtractionProvider = DeterministicProvider()
    if body.service_mode == "real":
        configured = real_provider()
        if configured is None:
            raise RealSandboxProviderUnavailable(
                "Le moteur IA réel a été demandé mais aucun n’est configuré : "
                "choisissez-en un dans Paramètres, section Moteur d’IA."
            )
        provider = configured
    started = time.perf_counter()
    preview = preview_email(
        _raw_message(body),
        fields,
        maximum_attachment_bytes=maximum_attachment_bytes,
        ocr_enabled=ocr_enabled,
        ocr_languages=ocr_languages,
        provider=provider,
    )
    values = preview["values"]
    validations = [
        {
            "key": value["key"],
            "label": value["label"],
            "result": value["result"],
            "explanation": value.get("explanation", "Valeur absente."),
            "evidence": value.get("source"),
        }
        for value in values
    ]
    found = sum(1 for value in values if value.get("found"))
    required = sum(1 for field in fields if field.required)
    required_found = sum(
        1
        for value in values
        if value.get("found")
        and next((field.required for field in fields if field.key == value["key"]), False)
    )
    completeness = round(100 * required_found / required) if required else 100
    needs_review = any(value["result"] == "human_review" for value in values)
    decision = (
        "human_review"
        if needs_review
        else ("incomplete" if preview["missing_fields"] else "complete")
    )
    missing = ", ".join(preview["missing_fields"])
    if missing:
        reply = f"Bonjour,\n\nMerci de nous transmettre : {missing}.\n\nCordialement,"
    elif needs_review:
        reply = (
            "Bonjour,\n\nNous avons bien reçu votre dossier. "
            "Il est en cours de vérification par notre équipe.\n\nCordialement,"
        )
    else:
        reply = "Bonjour,\n\nVotre dossier est complet et peut être analysé.\n\nCordialement,"
    total_duration = round((time.perf_counter() - started) * 1000, 3)
    extraction_duration = float(preview.get("metrics", {}).get("duration_ms", 0) or 0)
    simulated = body.service_mode == "simulated"
    steps = [
        ("ingestion", "E-mail chargé dans le sandbox", 0.1),
        ("classification", "Type de dossier imposé par le scénario", 0.0),
        ("security", "Contenu traité comme donnée non fiable", 0.1),
        (
            "attachments",
            f"{len(preview['attachments'])} pièce(s) contrôlée(s)",
            max(total_duration - extraction_duration, 0) / 3,
        ),
        ("text_ocr", "Texte et OCR analysés selon la configuration", 0.0),
        (
            "structured_extraction",
            f"{found} valeur(s) détectée(s) par {preview['metrics'].get('provider', 'inconnu')}",
            extraction_duration,
        ),
        ("validation", f"{len(validations)} contrôle(s) exécuté(s)", 0.1),
        ("completeness_risk", f"Complétude calculée à {completeness} %", 0.1),
        ("decision", f"Décision calculée : {DECISION_LABELS[decision]}", 0.1),
        ("rag", "Aucune source suffisante dans le sandbox", 0.0),
        ("reply", "Réponse préparée, jamais envoyée", 0.1),
    ]
    return {
        **preview,
        "validations": validations,
        "completeness": completeness,
        "decision": decision,
        "reply_preview": {"subject": f"Re: {body.subject}", "body": reply},
        "rag": {
            "status": "insufficient_source",
            "conclusion": "Source insuffisante",
            "citations": [],
        },
        "timeline": [
            {
                "index": index + 1,
                "step": step,
                "status": "simulated" if simulated else "completed",
                "detail": detail,
                "duration_ms": round(duration, 3),
                "attempts": 1,
            }
            for index, (step, detail, duration) in enumerate(steps)
        ],
        "safety": {
            "production_writes": 0,
            "emails_sent": 0,
            "files_persisted": 0,
            "prompt_injection_ignored": preview["prompt_injection_detected"],
        },
        "service_mode_requested": body.service_mode,
        "service_mode_used": body.service_mode,
        "execution": {
            "duration_ms": total_duration,
            "provider": preview["metrics"].get("provider"),
            "model": preview["metrics"].get("model"),
            "tokens": preview["metrics"].get("tokens", 0),
            "estimated_cost": preview["metrics"].get("estimated_cost", 0),
        },
    }
