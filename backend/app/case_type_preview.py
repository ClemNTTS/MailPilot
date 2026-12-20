from email import policy
from email.parser import BytesParser
from typing import Any

from . import models
from .ai import ExtractionProvider, extraction_provider
from .document_text import extract
from .file_security import inspect_file
from .services import ensure_safe_document
from .validators import validate_value


def preview_email(
    raw: bytes,
    fields: list[models.FieldDefinition],
    *,
    maximum_attachment_bytes: int,
    ocr_enabled: bool = True,
    ocr_languages: str = "fra+eng",
    provider: ExtractionProvider | None = None,
) -> dict[str, Any]:
    message = BytesParser(policy=policy.default).parsebytes(raw)
    body_parts: list[str] = []
    attachment_previews: list[dict[str, Any]] = []
    extracted_documents: list[tuple[str, str]] = []
    for part in message.walk():
        disposition = part.get_content_disposition()
        if part.get_content_type() == "text/plain" and disposition != "attachment":
            try:
                body_parts.append(str(part.get_content()))
            except (LookupError, UnicodeDecodeError):
                payload = part.get_payload(decode=True)
                body_parts.append(
                    payload.decode("utf-8", errors="replace")
                    if isinstance(payload, bytes)
                    else str(payload or "")
                )
        if disposition != "attachment" and not part.get_filename():
            continue
        data = part.get_payload(decode=True)
        data = data if isinstance(data, bytes) else b""
        inspection = inspect_file(
            data,
            part.get_filename(),
            part.get_content_type(),
            maximum_attachment_bytes,
        )
        preview: dict[str, Any] = {
            "filename": inspection.filename,
            "declared_mime": part.get_content_type(),
            "detected_mime": inspection.detected_mime,
            "size": len(data),
            "status": inspection.status,
            "security_reason": inspection.reason,
            "characters": 0,
            "page_count": None,
        }
        if inspection.accepted:
            try:
                text, page_count = extract(
                    data,
                    inspection.detected_mime,
                    inspection.filename,
                    ocr_enabled=ocr_enabled,
                    ocr_languages=ocr_languages,
                )
            except Exception as exc:
                preview["status"] = "extraction_failed"
                preview["security_reason"] = type(exc).__name__
            else:
                preview["characters"] = len(text)
                preview["page_count"] = page_count
                preview["text_excerpt"] = text[:500]
                extracted_documents.append((inspection.filename, text))
        attachment_previews.append(preview)

    subject = str(message.get("subject", ""))
    sender = str(message.get("from", ""))
    body = "\n".join(body_parts)
    document_text = "\n\n".join(
        f"--- Pièce jointe : {filename} ---\n{text}" for filename, text in extracted_documents
    )
    combined = (
        f"Objet : {subject}\nExpéditeur : {sender}\n\nCorps :\n{body}\n\n"
        f"Pièces jointes :\n{document_text}"
    )
    schema = {
        field.key: {
            "type": field.field_type,
            "description": field.ai_optimized_description or field.description,
            "required": str(field.required),
        }
        for field in fields
    }
    result, metrics = (provider or extraction_provider()).extract(combined, schema)
    returned = {item.key: item for item in result.fields}
    values: list[dict[str, Any]] = []
    missing: list[str] = []
    for field in fields:
        item = returned.get(field.key)
        if not item or not item.found:
            if field.required:
                missing.append(field.label)
            values.append(
                {
                    "key": field.key,
                    "label": field.label,
                    "found": False,
                    "required": field.required,
                    "confidence": 0,
                    "result": "missing" if field.required else "optional_missing",
                }
            )
            continue
        display_value = str(item.raw_value or item.normalized_value or "")
        deterministic = validate_value(
            field.field_type,
            display_value,
            field.validation_rules or {},
        )
        source_filename = next(
            (
                filename
                for filename, text in extracted_documents
                if item.source_excerpt and item.source_excerpt in text
            ),
            None,
        )
        values.append(
            {
                "key": field.key,
                "label": field.label,
                "found": True,
                "required": field.required,
                "raw_value": item.raw_value,
                "normalized_value": (
                    deterministic.normalized if deterministic.valid else item.normalized_value
                ),
                "confidence": item.confidence,
                "result": (
                    "human_review"
                    if not deterministic.valid or item.confidence < 0.85
                    else "warning"
                    if deterministic.uncertain
                    else "pass"
                ),
                "explanation": deterministic.explanation,
                "source": {
                    "type": "attachment" if source_filename else "email",
                    "filename": source_filename,
                    "excerpt": item.source_excerpt,
                },
            }
        )
    return {
        "email": {
            "subject": subject,
            "sender": sender,
            "body_excerpt": body[:1000],
        },
        "attachments": attachment_previews,
        "values": values,
        "missing_fields": missing,
        "prompt_injection_detected": ensure_safe_document(combined),
        "metrics": metrics,
    }
