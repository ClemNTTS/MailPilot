from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..database import settings, utcnow
from ..file_security import ClamAVScanner, inspect_file
from ..services import audit, validate_case
from ..storage import put


class InvalidPortalLink(ValueError):
    pass


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def signed_token(expires_at: datetime) -> str:
    nonce = secrets.token_urlsafe(32)
    expiry = str(int(expires_at.timestamp()))
    payload = f"{nonce}.{expiry}"
    signature = hmac.new(
        settings.secret_key.encode(), payload.encode(), hashlib.sha256
    ).hexdigest()
    return f"{payload}.{signature}"


def valid_signature(token: str) -> bool:
    try:
        nonce, expiry, signature = token.split(".", 2)
        payload = f"{nonce}.{expiry}"
        expected = hmac.new(
            settings.secret_key.encode(), payload.encode(), hashlib.sha256
        ).hexdigest()
        return hmac.compare_digest(signature, expected) and int(expiry) >= int(
            utcnow().timestamp()
        )
    except (TypeError, ValueError):
        return False


def create_link(
    db: Session,
    case: models.Case,
    user: models.User,
    recipient_email: str,
    allowed_field_keys: list[str],
    requested_documents: list[str],
    expires_in_hours: int,
    max_uses: int,
) -> tuple[models.PublicPortalLink, str]:
    if case.organization_id != user.organization_id:
        raise ValueError("Le dossier n’appartient pas à cette organisation")
    definitions = db.scalars(
        select(models.FieldDefinition).where(
            models.FieldDefinition.case_type_id == case.case_type_id
        )
    ).all()
    valid_keys = {field.key for field in definitions}
    selected = sorted(set(allowed_field_keys))
    if not selected and not requested_documents:
        raise ValueError("Sélectionnez au moins un champ ou un document")
    if not set(selected).issubset(valid_keys):
        raise ValueError("Un champ demandé n’appartient pas à ce type de dossier")
    expires_at = utcnow() + timedelta(hours=expires_in_hours)
    raw_token = signed_token(expires_at)
    link = models.PublicPortalLink(
        organization_id=user.organization_id,
        case_id=case.id,
        created_by=user.id,
        token_hash=token_hash(raw_token),
        recipient_email=recipient_email,
        allowed_field_keys=selected,
        requested_documents=sorted(set(requested_documents)),
        expires_at=expires_at,
        max_uses=max_uses,
    )
    db.add(link)
    db.flush()
    audit(
        db,
        user.organization_id,
        "public_portal_link_created",
        "public_portal_link",
        link.id,
        "Lien public sécurisé créé",
        case_id=case.id,
        user_id=user.id,
        after={
            "expires_at": link.expires_at.isoformat(),
            "max_uses": max_uses,
            "allowed_field_keys": selected,
            "requested_documents": link.requested_documents,
        },
    )
    db.commit()
    return link, raw_token


def resolve_link(db: Session, token: str, lock: bool = False) -> models.PublicPortalLink:
    if not valid_signature(token):
        raise InvalidPortalLink("Lien indisponible")
    query = select(models.PublicPortalLink).where(
        models.PublicPortalLink.token_hash == token_hash(token)
    )
    if lock:
        query = query.with_for_update()
    link = db.scalar(query)
    if (
        not link
        or link.status != "active"
        or link.revoked_at
        or link.expires_at <= utcnow()
        or link.use_count >= link.max_uses
    ):
        raise InvalidPortalLink("Lien indisponible")
    return link


def public_context(db: Session, link: models.PublicPortalLink) -> dict[str, Any]:
    case = db.get(models.Case, link.case_id)
    if not case or case.organization_id != link.organization_id:
        raise InvalidPortalLink("Lien indisponible")
    definitions = db.scalars(
        select(models.FieldDefinition).where(
            models.FieldDefinition.case_type_id == case.case_type_id,
            models.FieldDefinition.key.in_(link.allowed_field_keys),
            models.FieldDefinition.is_active.is_(True),
        )
    ).all()
    values = db.execute(
        select(models.FieldDefinition.key, models.ExtractedFieldValue.display_value)
        .join(
            models.ExtractedFieldValue,
            models.ExtractedFieldValue.field_definition_id == models.FieldDefinition.id,
        )
        .where(
            models.ExtractedFieldValue.case_id == case.id,
            models.FieldDefinition.key.in_(link.allowed_field_keys),
        )
    ).all()
    current = {key: value for key, value in values}
    return {
        "available": True,
        "reference": case.external_reference,
        "title": case.title,
        "expires_at": link.expires_at,
        "remaining_uses": link.max_uses - link.use_count,
        "fields": [
            {
                "key": field.key,
                "label": field.label,
                "description": field.description,
                "field_type": field.field_type,
                "required": field.required,
                "value": current.get(field.key),
            }
            for field in sorted(definitions, key=lambda item: item.order_index)
        ],
        "requested_documents": link.requested_documents,
        "constraints": {
            "max_file_size_mb": 15,
            "accepted_formats": ["PDF", "DOCX", "XLSX", "PNG", "JPEG"],
        },
    }


def submit(
    db: Session,
    link: models.PublicPortalLink,
    fields: dict[str, str],
    attachments: list[dict[str, str]],
    ip: str | None,
    user_agent: str | None,
) -> models.PublicPortalSubmission:
    case = db.get(models.Case, link.case_id)
    if not case or case.organization_id != link.organization_id:
        raise InvalidPortalLink("Lien indisponible")
    if not set(fields).issubset(set(link.allowed_field_keys)):
        raise ValueError("Un champ envoyé n’est pas autorisé")
    if link.requested_documents and not attachments:
        raise ValueError("Ajoutez au moins un document demandé")
    definitions = {
        field.key: field
        for field in db.scalars(
            select(models.FieldDefinition).where(
                models.FieldDefinition.case_type_id == case.case_type_id,
                models.FieldDefinition.key.in_(link.allowed_field_keys),
            )
        ).all()
    }
    for key, display_value in fields.items():
        definition = definitions.get(key)
        if not definition:
            continue
        value = db.scalar(
            select(models.ExtractedFieldValue).where(
                models.ExtractedFieldValue.case_id == case.id,
                models.ExtractedFieldValue.field_definition_id == definition.id,
            )
        )
        if not value:
            value = models.ExtractedFieldValue(
                case_id=case.id,
                field_definition_id=definition.id,
                raw_value=display_value,
                normalized_value={"value": display_value},
                display_value=display_value,
                confidence=1,
                source_type="external_portal",
                extraction_method="external_submission",
                status="confirmed",
                manually_corrected=True,
            )
            db.add(value)
        else:
            value.raw_value = display_value
            value.display_value = display_value
            value.normalized_value = {"value": display_value}
            value.confidence = 1
            value.source_type = "external_portal"
            value.extraction_method = "external_submission"
            value.status = "confirmed"
            value.manually_corrected = True

    settings_row = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == link.organization_id
        )
    )
    maximum = (settings_row.attachment_max_size_mb if settings_row else 15) * 1024 * 1024
    attachment_ids: list[str] = []
    for item in attachments:
        try:
            data = base64.b64decode(item["content_base64"], validate=True)
        except Exception as exc:
            raise ValueError("Le contenu d’une pièce jointe est invalide") from exc
        inspection = inspect_file(data, item["filename"], item.get("mime_type", ""), maximum)
        if not inspection.accepted:
            raise ValueError(f"Fichier refusé : {inspection.reason}")
        if settings.clamav_enabled:
            antivirus = ClamAVScanner(settings.clamav_host, settings.clamav_port).scan(data)
            if antivirus.status != "clean":
                raise ValueError("Fichier refusé par le contrôle antivirus")
        digest = hashlib.sha256(data).hexdigest()
        existing = db.scalar(
            select(models.Attachment).where(
                models.Attachment.case_id == case.id,
                models.Attachment.sha256 == digest,
            )
        )
        if existing:
            attachment_ids.append(existing.id)
            continue
        key = (
            f"{link.organization_id}/cases/{case.id}/portal/"
            f"{digest}-{inspection.filename}"
        )
        put(key, data, inspection.detected_mime)
        attachment = models.Attachment(
            email_message_id=None,
            case_id=case.id,
            filename=inspection.filename,
            mime_type=inspection.detected_mime,
            size=len(data),
            storage_key=key,
            sha256=digest,
            extraction_status="queued",
            metadata_={
                "source": "external_portal",
                "portal_link_id": link.id,
                "antivirus_status": "clean" if settings.clamav_enabled else "not_enabled",
            },
        )
        db.add(attachment)
        db.flush()
        attachment_ids.append(attachment.id)

    submission = models.PublicPortalSubmission(
        organization_id=link.organization_id,
        case_id=case.id,
        link_id=link.id,
        submitted_fields=fields,
        attachment_ids=attachment_ids,
        ip_hash=hashlib.sha256(ip.encode()).hexdigest() if ip else None,
        user_agent_hash=hashlib.sha256(user_agent.encode()).hexdigest()
        if user_agent
        else None,
    )
    db.add(submission)
    link.use_count += 1
    link.last_used_at = utcnow()
    if link.use_count >= link.max_uses:
        link.status = "consumed"
    validate_case(db, case)
    audit(
        db,
        link.organization_id,
        "public_portal_submission_received",
        "public_portal_submission",
        submission.id,
        "Informations externes reçues et contrôlées",
        case_id=case.id,
        after={
            "field_keys": sorted(fields),
            "attachment_count": len(attachment_ids),
            "link_consumed": link.status == "consumed",
        },
    )
    db.commit()
    return submission
