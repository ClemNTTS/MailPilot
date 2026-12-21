import base64
import hashlib
import hmac
import json
import logging
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from .. import models
from ..database import utcnow
from ..security import cipher
from .security import DestinationRefused, check_destination

logger = logging.getLogger(__name__)

TEST_EVENT = "integration.test"
PAYLOAD_KINDS = {"case", "document"}
MAX_ATTEMPTS = 3
# The document travels in the JSON body, base64-encoded (4 bytes sent for 3 bytes of file).
MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
REQUEST_TIMEOUT_SECONDS = 10
# Reading the answer is bounded too: a receiver that drips bytes cannot hold a worker.
RESPONSE_DEADLINE_SECONDS = 30
MAX_RESPONSE_BYTES = 16 * 1024
# Sending the body is bounded as a whole: httpx only bounds each write, so a receiver that
# reads a few bytes at a time could otherwise hold a 13 MB upload for a very long time.
UPLOAD_DEADLINE_SECONDS = 120
UPLOAD_CHUNK_BYTES = 64 * 1024
# A delivery left in "sending" this long belongs to a worker that died: it is taken back.
# It must stay above the longest send that can still be running, or the receiver gets the
# delivery twice. The network part is bounded (connection 10 s + upload 120 s + answer
# 30 s, plus one last 10 s read: under 3 minutes); generating the document is not bounded
# by a timer but takes seconds. 15 minutes leaves a wide margin, and only delays the retry
# of a delivery whose worker crashed.
STALE_SENDING_MINUTES = 15
PENDING_STATUSES = ("queued", "sending")
INTERRUPTED = "L’envoi a été interrompu avant d’obtenir une réponse du destinataire."
MAPPING_HINT = (
    " Complétez le mapping des variables du modèle « {name} » (menu Templates, ouvrir le "
    "modèle, « Mapping des variables »), puis relancez l’envoi."
)
CONTENT_TYPES = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}


class DeliveryError(Exception):
    """The delivery cannot be sent; the message is shown to the administrator, in French.

    ``retryable`` is false when trying again without a change of configuration cannot help.
    """

    def __init__(self, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable


def _values(db: Session, case: models.Case) -> dict[str, Any]:
    rows = db.execute(
        select(models.FieldDefinition, models.ExtractedFieldValue)
        .join(models.ExtractedFieldValue, models.ExtractedFieldValue.field_definition_id == models.FieldDefinition.id)
        .where(models.ExtractedFieldValue.case_id == case.id)
    ).all()
    return {
        field.key: {
            "value": value.display_value,
            "normalized_value": value.normalized_value,
            "status": value.status,
            "confidence": value.confidence,
            "source": {
                "type": value.source_type, "email_id": value.source_email_id,
                "attachment_id": value.source_attachment_id, "page": value.source_page,
                "excerpt": value.source_excerpt,
            },
        }
        for field, value in rows
    }


def apply_mapping(values: dict[str, Any], mapping: dict[str, str]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for target, source in mapping.items():
        value = values.get(source, {}).get("value")
        cursor = result
        chunks = target.split(".")
        for key in chunks[:-1]: cursor = cursor.setdefault(key, {})
        cursor[chunks[-1]] = value
    return result


def case_payload(db: Session, case: models.Case, mapping: models.IntegrationMapping | None = None) -> dict[str, Any]:
    values = _values(db, case)
    payload = {
        "schema_version": "1.0", "exported_at": datetime.now(UTC).isoformat(),
        "case": {"id": case.id, "reference": case.external_reference, "title": case.title,
                 "status": case.status, "risk_level": case.risk_level,
                 "completeness_score": case.completeness_score, "received_at": case.received_at.isoformat()},
        "values": values,
    }
    if mapping:
        payload["mapping"] = {"id": mapping.id, "name": mapping.name, "version": mapping.version, "target_system": mapping.target_system}
        payload["target"] = apply_mapping(values, mapping.field_mapping or {})
    return payload


def case_type_family(db: Session, case_type_id: str | None) -> str | None:
    """The stable identity of a case type across its versions."""
    kind = db.get(models.CaseType, case_type_id) if case_type_id else None
    return (kind.family_id or kind.id) if kind else None


def queue_event(db: Session, case: models.Case, event_type: str) -> list[models.IntegrationDelivery]:
    """Record one delivery per connector listening to ``event_type``.

    Called at the end of the case pipeline: it only writes rows. Generating a document and
    reaching the receiver belong to ``deliver``. A connector that cannot be queued is logged
    and skipped, it never fails the pipeline.

    A case that is processed again does not pile deliveries up: while one for the same
    connector, case and event is still to be sent, no other is created. One that is waiting
    takes the current state of the case instead. Once it is sent, a later run sends again.
    """
    connectors = db.scalars(select(models.IntegrationConnector).where(
        models.IntegrationConnector.organization_id == case.organization_id,
        models.IntegrationConnector.status == "enabled",
    )).all()
    queued: list[models.IntegrationDelivery] = []
    family: str | None = None
    for connector in connectors:
        if event_type not in (connector.event_types or []):
            continue
        try:
            with db.begin_nested():
                if connector.case_type_family:
                    family = family or case_type_family(db, case.case_type_id)
                    if connector.case_type_family != family:
                        continue
                mapping = db.get(models.IntegrationMapping, connector.mapping_id) if connector.mapping_id else None
                if mapping and mapping.status != "published":
                    continue
                payload = {"event": event_type, "data": case_payload(db, case, mapping)}
                pending = db.execute(select(models.IntegrationDelivery.id, models.IntegrationDelivery.status).where(
                    models.IntegrationDelivery.connector_id == connector.id,
                    models.IntegrationDelivery.case_id == case.id,
                    models.IntegrationDelivery.event_type == event_type,
                    models.IntegrationDelivery.status.in_(PENDING_STATUSES),
                )).all()
                if pending:
                    # Only a delivery nobody has claimed yet may still change.
                    waiting = [row.id for row in pending if row.status == "queued"]
                    if waiting:
                        db.execute(update(models.IntegrationDelivery).where(
                            models.IntegrationDelivery.id.in_(waiting), models.IntegrationDelivery.status == "queued",
                        ).values(payload=payload).execution_options(synchronize_session=False))
                    continue
                delivery = models.IntegrationDelivery(organization_id=case.organization_id, connector_id=connector.id,
                    case_id=case.id, event_type=event_type, payload=payload)
                db.add(delivery); db.flush(); queued.append(delivery)
        except Exception:
            logger.exception("integration delivery not queued for connector %s", connector.id)
    return queued


def published_template(db: Session, connector: models.IntegrationConnector) -> models.DocumentTemplate:
    """The template a connector sends: the published version of the one that was chosen."""
    chosen = db.get(models.DocumentTemplate, connector.template_id) if connector.template_id else None
    if not chosen or chosen.organization_id != connector.organization_id:
        raise DeliveryError("Le modèle de document choisi n’existe plus. Choisissez-en un autre dans le connecteur.")
    template: models.DocumentTemplate | None = chosen
    if chosen.status != "published":
        # Publishing a new version supersedes the chosen one: follow the name.
        template = db.scalar(select(models.DocumentTemplate).where(
            models.DocumentTemplate.organization_id == connector.organization_id,
            models.DocumentTemplate.name == chosen.name,
            models.DocumentTemplate.status == "published",
        ).order_by(models.DocumentTemplate.version.desc()))
    if not template:
        raise DeliveryError(f"Le modèle « {chosen.name} » n’est plus publié. Publiez-le ou choisissez-en un autre dans le connecteur.")
    if template.security_status in {"infected", "quarantined"}:
        raise DeliveryError(f"Le modèle « {template.name} » est en quarantaine : il ne peut pas être envoyé.")
    return template


def _attachment(template: models.DocumentTemplate, filename: str, content: bytes) -> dict[str, Any]:
    if len(content) > MAX_DOCUMENT_BYTES:
        raise DeliveryError(
            f"Le document généré pèse {len(content) / 1048576:.1f} Mo : la limite d’envoi est de "
            f"{MAX_DOCUMENT_BYTES // 1048576} Mo. Allégez le modèle « {template.name} »."
        )
    return {
        "filename": filename,
        "content_type": CONTENT_TYPES.get(template.file_type, "application/octet-stream"),
        "size": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "template": {"id": template.id, "name": template.name, "version": template.version},
        "encoding": "base64",
        "content": base64.b64encode(content).decode(),
    }


def _sample_document(template: models.DocumentTemplate) -> dict[str, Any]:
    """The template filled with placeholder values, for a test: no case, nothing stored."""
    from ..office import render
    from ..storage import get

    values: dict[str, object] = {variable: f"Exemple ({variable})" for variable in template.detected_variables or []}
    try:
        content = render(get(template.storage_key), template.file_type, values)
    except Exception as exc:
        logger.warning("sample document failed for template %s: %s", template.id, type(exc).__name__)
        raise DeliveryError(f"Le modèle « {template.name} » n’a pas pu être rempli pour le test.", retryable=True) from exc
    return _attachment(template, f"TEST-{template.name}.{template.file_type}", content)


def _case_document(db: Session, delivery: models.IntegrationDelivery, template: models.DocumentTemplate) -> dict[str, Any]:
    """Generate the document with the code used everywhere else, then read it back.

    The document is recorded on the case like one generated by hand. A new attempt of the
    same delivery sends the document already generated.
    """
    from fastapi import HTTPException

    from ..storage import get
    from ..templates.router import queue_generated_document
    from ..workers import generate_document

    case = db.get(models.Case, delivery.case_id) if delivery.case_id else None
    if not case or case.organization_id != delivery.organization_id:
        raise DeliveryError("Le dossier à l’origine de cet envoi n’existe plus.")
    document = db.get(models.GeneratedDocument, delivery.generated_document_id) if delivery.generated_document_id else None
    if document and (document.case_id != case.id or not document.storage_key):
        document = None
    if not document or document.generation_status != "completed":
        # An attempt interrupted before the generation ran left its document waiting: it is
        # generated now, rather than adding a second one to the case.
        if not document or document.generation_status != "queued" or document.template_id != template.id:
            try:
                # No user is behind an automatic delivery.
                document = queue_generated_document(db, case, template, None)
            except HTTPException as exc:
                detail: dict[str, Any] = exc.detail if isinstance(exc.detail, dict) else {}
                hint = MAPPING_HINT.format(name=template.name) if detail.get("code") == "template_mapping_invalid" else ""
                raise DeliveryError(f"Le document n’a pas pu être généré : {detail.get('message') or 'modèle invalide'}.{hint}") from exc
            delivery.generated_document_id = document.id
            # The generation task works in its own session: it must see the rows. The
            # delivery is already claimed ("sending"), so nobody else picks it up meanwhile.
            db.commit()
        generate_document(document.id)
        db.refresh(document)
        if document.generation_status != "completed":
            reason = str((document.errors or {}).get("message") or "erreur inconnue").rstrip(".")
            hint = MAPPING_HINT.format(name=template.name) if reason.startswith("Variables sans mapping") else ""
            raise DeliveryError(f"Le document n’a pas pu être généré : {reason}.{hint}")
    try:
        content = get(document.storage_key)
    except Exception as exc:
        logger.warning("generated document %s unreadable: %s", document.id, type(exc).__name__)
        raise DeliveryError("Le document généré est introuvable dans le stockage.", retryable=True) from exc
    return _attachment(template, document.filename, content)


def _post(url: str, body: bytes, headers: dict[str, str]) -> tuple[int, str]:
    """POST ``body`` and return the status code with the start of the answer.

    Redirects are never followed (also httpx's default): the address a redirect points to
    has not been through ``check_destination``.
    """
    upload_deadline = time.monotonic() + UPLOAD_DEADLINE_SECONDS

    def upload() -> Iterator[bytes]:
        for start in range(0, len(body), UPLOAD_CHUNK_BYTES):
            if time.monotonic() > upload_deadline:
                raise httpx.WriteTimeout("upload deadline exceeded")
            yield body[start:start + UPLOAD_CHUNK_BYTES]

    received = bytearray()
    # The length is announced: the body is not sent with a chunked transfer encoding.
    headers = {**headers, "content-length": str(len(body))}
    with httpx.Client(timeout=REQUEST_TIMEOUT_SECONDS, follow_redirects=False) as client:
        with client.stream("POST", url, content=upload(), headers=headers) as response:
            deadline = time.monotonic() + RESPONSE_DEADLINE_SECONDS
            for chunk in response.iter_bytes():
                received.extend(chunk)
                if len(received) >= MAX_RESPONSE_BYTES or time.monotonic() > deadline:
                    break
            return response.status_code, bytes(received[:MAX_RESPONSE_BYTES]).decode("utf-8", "replace")


def _fail(delivery: models.IntegrationDelivery, connector: models.IntegrationConnector, message: str, retryable: bool = True) -> models.IntegrationDelivery:
    delivery.status = "failed"; delivery.error = message[:2000]; connector.last_delivery_error = delivery.error
    if not retryable:
        # Automatic retries stop; the administrator can still retry by hand after a fix.
        delivery.attempt_count = max(delivery.attempt_count, MAX_ATTEMPTS)
    return delivery


def claim(db: Session, delivery: models.IntegrationDelivery, manual: bool = False) -> bool:
    """Take ``delivery`` for sending. True for one caller only, whoever else holds the row.

    A single conditional UPDATE moves it to "sending" and counts the attempt; it is
    committed at once so every other caller (the task queued with the event, the periodic
    task, a manual retry) sees it. Automatic callers take a delivery that waits or failed
    with attempts left, or one abandoned in "sending" by a worker that died. A manual retry
    takes a failed or cancelled one, whatever its number of attempts.
    """
    row = models.IntegrationDelivery
    if manual:
        sendable = and_(row.status.in_(["failed", "cancelled"]), row.event_type != TEST_EVENT)
    else:
        stale = utcnow() - timedelta(minutes=STALE_SENDING_MINUTES)
        sendable = and_(row.attempt_count < MAX_ATTEMPTS, or_(
            row.status.in_(["queued", "failed"]),
            and_(row.status == "sending", row.updated_at < stale),
        ))
    changed = db.execute(update(row).where(row.id == delivery.id, sendable).values(
        status="sending", attempt_count=row.attempt_count + 1, updated_at=utcnow(),
    ).execution_options(synchronize_session=False))
    db.commit()
    try:
        db.refresh(delivery)
    except Exception:
        # The row is gone (its connector was deleted): nothing to send.
        return False
    return bool(getattr(changed, "rowcount", 0) == 1)


def abandon_stale(db: Session) -> int:
    """Close the deliveries left in "sending" that will not be sent again automatically.

    Those with attempts left are taken back by ``claim``; a connection test and a delivery
    out of attempts end as failed, so the administrator sees them and can retry by hand.
    """
    row = models.IntegrationDelivery
    stale = utcnow() - timedelta(minutes=STALE_SENDING_MINUTES)
    changed = db.execute(update(row).where(
        row.status == "sending", row.updated_at < stale,
        or_(row.attempt_count >= MAX_ATTEMPTS, row.event_type == TEST_EVENT),
    ).values(status="failed", error=INTERRUPTED, updated_at=utcnow()).execution_options(synchronize_session=False))
    db.commit()
    return int(getattr(changed, "rowcount", 0) or 0)


def deliver(db: Session, delivery: models.IntegrationDelivery, allow_disabled: bool = False, manual: bool = False) -> models.IntegrationDelivery:
    """Send one delivery, if this caller is the one that claims it.

    Never raises. The claim and the outcome are both committed here: whatever happens the
    delivery ends as delivered, failed or cancelled. A delivery somebody else claimed is
    returned as it is, untouched.
    """
    if not claim(db, delivery, manual=manual):
        return delivery
    return send_claimed(db, delivery, allow_disabled=allow_disabled)


def send_claimed(db: Session, delivery: models.IntegrationDelivery, allow_disabled: bool = False) -> models.IntegrationDelivery:
    """Send a delivery this caller has claimed, and commit its final status."""
    delivery_id = delivery.id
    try:
        _send(db, delivery, allow_disabled)
        db.commit()
    except Exception as exc:
        logger.exception("delivery %s failed unexpectedly", delivery_id)
        db.rollback()
        try:
            db.refresh(delivery)
            connector = db.get(models.IntegrationConnector, delivery.connector_id)
            delivery.status = "failed"; delivery.error = f"L’envoi a échoué de façon inattendue ({type(exc).__name__})."
            if connector: connector.last_delivery_error = delivery.error
            db.commit()
        except Exception:
            # The row is gone, or the database is: a delivery still "sending" is taken back later.
            db.rollback()
    return delivery


def _send(db: Session, delivery: models.IntegrationDelivery, allow_disabled: bool) -> models.IntegrationDelivery:
    connector = db.get(models.IntegrationConnector, delivery.connector_id)
    if not connector or connector.organization_id != delivery.organization_id or (connector.status != "enabled" and not allow_disabled):
        # Nothing was attempted: the claim's attempt is given back.
        delivery.attempt_count = max(delivery.attempt_count - 1, 0)
        delivery.status = "cancelled"; delivery.error = "Connecteur désactivé ou introuvable"; return delivery
    delivery.response_status = None; delivery.response_body = None; delivery.error = None
    try:
        check_destination(connector.endpoint_url)
    except DestinationRefused as exc:
        # Retrying cannot help: the address itself is refused.
        delivery.status = "cancelled"; delivery.error = str(exc); connector.last_delivery_error = delivery.error
        return delivery
    envelope = {key: value for key, value in (delivery.payload or {}).items() if key != "document"}
    if connector.payload_kind == "document":
        try:
            template = published_template(db, connector)
            envelope["document"] = _sample_document(template) if delivery.event_type == TEST_EVENT else _case_document(db, delivery, template)
        except DeliveryError as exc:
            return _fail(delivery, connector, str(exc), exc.retryable)
        except Exception as exc:
            logger.exception("document of delivery %s failed", delivery.id)
            return _fail(delivery, connector, f"Le document n’a pas pu être préparé ({type(exc).__name__}).")
    body = json.dumps(envelope, ensure_ascii=False, separators=(",", ":")).encode()
    if "document" in envelope:
        # The file itself is not kept on the delivery, only what identifies it.
        delivery.payload = {**envelope, "document": {key: value for key, value in envelope["document"].items() if key != "content"}}
    headers = {"content-type": "application/json", "user-agent": "MailPilot/1.0", "x-mailpilot-event": delivery.event_type, "x-mailpilot-delivery": delivery.id}
    if connector.encrypted_secret:
        # The timestamp is signed with the body: a receiver that refuses old timestamps
        # cannot be replayed a captured delivery. The body includes the document, if any.
        timestamp = str(int(time.time()))
        secret = cipher().decrypt(connector.encrypted_secret.encode())
        headers["x-mailpilot-timestamp"] = timestamp
        headers["x-mailpilot-signature"] = "sha256=" + hmac.new(
            secret, timestamp.encode() + b"." + body, hashlib.sha256
        ).hexdigest()
    try:
        status_code, text = _post(connector.endpoint_url, body, headers)
    except httpx.TimeoutException:
        return _fail(delivery, connector, "Le destinataire n’a pas répondu ou n’a pas reçu l’envoi dans le délai imparti.")
    except Exception as exc:
        return _fail(delivery, connector, f"Connexion impossible avec le destinataire : {str(exc)[:500] or type(exc).__name__}")
    delivery.response_status = status_code; delivery.response_body = text[:2000]
    if 300 <= status_code < 400:
        return _fail(delivery, connector, f"Le destinataire a répondu par une redirection ({status_code}). MailPilot ne suit pas les redirections : indiquez l’adresse finale.", retryable=False)
    if not 200 <= status_code < 300:
        return _fail(delivery, connector, f"Le destinataire a répondu avec le code {status_code}.")
    delivery.status = "delivered"; delivery.delivered_at = utcnow()
    connector.last_delivery_at = delivery.delivered_at; connector.last_delivery_error = None
    return delivery


def sample_payload(db: Session, connector: models.IntegrationConnector) -> dict[str, Any]:
    """What a test sends: a fictitious case, flagged as a test, with the organization's own fields."""
    query = select(models.FieldDefinition.key).join(models.CaseType).where(
        models.CaseType.organization_id == connector.organization_id, models.FieldDefinition.is_active.is_(True))
    if connector.case_type_family:
        query = query.where(models.CaseType.family_id == connector.case_type_family)
    keys = list(dict.fromkeys(db.scalars(query.limit(200)).all()))[:8] or ["company_name"]
    values = {key: {"value": f"Exemple ({key})", "normalized_value": None, "status": "extracted", "confidence": 0.98,
                    "source": {"type": "email", "email_id": None, "attachment_id": None, "page": None, "excerpt": None}} for key in keys}
    return {"event": TEST_EVENT, "test": True, "data": {
        "schema_version": "1.0", "exported_at": datetime.now(UTC).isoformat(),
        "case": {"id": "00000000-0000-0000-0000-000000000000", "reference": "TEST-0000-000000", "title": "Dossier d’exemple (test MailPilot)",
                 "status": "complete", "risk_level": "low", "completeness_score": 100, "received_at": datetime.now(UTC).isoformat()},
        "values": values}}
