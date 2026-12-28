"""IMAP/SMTP adapter. Network access is only performed by Celery workers."""

import email
import imaplib
import smtplib
import ssl
import hashlib
import time
import calendar
from datetime import datetime, timedelta
from email.header import decode_header, make_header
from email.message import EmailMessage as SMTPMessage
from email.utils import getaddresses, make_msgid, parseaddr
from typing import Any, cast
from sqlalchemy import select
from sqlalchemy.orm import Session
from . import models, routing
from .database import SessionLocal, utcnow
from .security import cipher
from .demo import keep_examples_apart
from .services import audit, create_reference, find_case_for_email, validate_case
from .storage import put
from .file_security import inspect_file


def _smtp_login(
    host: str,
    port: int,
    username: str,
    password: str,
    security: str = "auto",
) -> smtplib.SMTP:
    client: smtplib.SMTP
    mode = (
        ("ssl" if port == 465 else "plain" if port == 1025 else "starttls")
        if security == "auto"
        else security
    )
    if mode == "ssl":
        client = smtplib.SMTP_SSL(host, port, timeout=15, context=ssl.create_default_context())
    else:
        client = smtplib.SMTP(host, port, timeout=15)
        client.ehlo()
        if mode == "starttls":
            client.starttls(context=ssl.create_default_context())
            client.ehlo()
    if mode != "plain":
        client.login(username, password)
    return client


def _text(message: email.message.Message) -> str:
    if message.is_multipart():
        for part in message.walk():
            if part.get_content_type() == "text/plain" and "attachment" not in (
                part.get("Content-Disposition", "").lower()
            ):
                payload = part.get_payload(decode=True)
                if isinstance(payload, bytes):
                    return payload.decode(part.get_content_charset() or "utf-8", errors="replace")
                return payload if isinstance(payload, str) else ""
        return ""
    payload = message.get_payload(decode=True)
    if isinstance(payload, bytes):
        return payload.decode(message.get_content_charset() or "utf-8", errors="replace")
    return payload if isinstance(payload, str) else ""


def _html(message: email.message.Message) -> str | None:
    parts = message.walk() if message.is_multipart() else [message]
    for part in parts:
        if (
            part.get_content_type() == "text/html"
            and "attachment" not in part.get("Content-Disposition", "").lower()
        ):
            payload = part.get_payload(decode=True)
            if isinstance(payload, bytes):
                return payload.decode(
                    part.get_content_charset() or "utf-8",
                    errors="replace",
                )
            return payload if isinstance(payload, str) else None
    return None


def _bytes_payload(part: email.message.Message) -> bytes:
    payload = part.get_payload(decode=True)
    if isinstance(payload, bytes):
        return payload
    if isinstance(payload, str):
        return payload.encode(part.get_content_charset() or "utf-8", errors="replace")
    return b""


def _header(value: object, fallback: str = "") -> str:
    """A header as text, whatever wrote it.

    Old software writes accents as raw bytes, with no encoding declared: such a header is
    read as UTF-8 when it is valid UTF-8, as Windows-1252 otherwise, so « Création » stays
    readable instead of stopping the message at the door.
    """
    if not value:
        return fallback
    try:
        decoded = decode_header(value)  # type: ignore[arg-type]
        if not any(charset == "unknown-8bit" for _, charset in decoded):
            return str(make_header(decoded))
        parts = []
        for chunk, _ in decoded:
            if isinstance(chunk, str):
                parts.append(chunk)
                continue
            try:
                parts.append(chunk.decode("utf-8"))
            except UnicodeDecodeError:
                parts.append(chunk.decode("cp1252", errors="replace"))
        return "".join(parts)
    except (LookupError, UnicodeDecodeError):
        return str(value)


def _automatic(message: email.message.Message, mailbox: models.Mailbox) -> bool:
    sender = parseaddr(message.get("From", ""))[1].lower()
    precedence = message.get("Precedence", "").lower()
    return (
        message.get("Auto-Submitted", "no").lower() != "no"
        or precedence in {"bulk", "junk", "list"}
        or sender.startswith(("no-reply", "noreply"))
        or sender == mailbox.email_address.lower()
    )


def _bounce(message: email.message.Message) -> bool:
    """A mail server reporting that one of our messages could not be delivered."""
    sender = parseaddr(message.get("From", ""))[1].lower()
    report = (
        message.get_content_type() == "multipart/report"
        and str(message.get_param("report-type", "")).lower() == "delivery-status"
    )
    return (
        report
        or bool(message.get("X-Failed-Recipients"))
        or sender.split("@")[0] in {"mailer-daemon", "postmaster"}
    )


def _has_document(message: email.message.Message) -> bool:
    return any(part.get_filename() for part in message.walk())


def _related_ids(message: email.message.Message) -> list[str]:
    values = [message.get("In-Reply-To", ""), *message.get("References", "").split()]
    return [value.strip() for value in values if value.strip()]


def _record_bounce(db: Session, mailbox: models.Mailbox, message: email.message.Message) -> None:
    """Mark the message that bounced as not delivered: the incident centre then shows it
    on its case. A bounce is never a reply, so it opens nothing and re-analyses nothing."""
    ids = _related_ids(message)
    sent = (
        db.scalar(
            select(models.EmailMessage)
            .join(models.Case, models.Case.id == models.EmailMessage.case_id)
            .where(
                models.Case.organization_id == mailbox.organization_id,
                models.EmailMessage.direction == "outbound",
                models.EmailMessage.internet_message_id.in_(ids),
            )
        )
        if ids
        else None
    )
    if not sent:
        return
    recipient = message.get("X-Failed-Recipients") or ", ".join(sent.recipients or [])
    sent.send_status = "failed"
    sent.send_error = f"Message non remis à {recipient} : adresse introuvable ou refusée."
    audit(
        db,
        mailbox.organization_id,
        "email_bounced",
        "email",
        sent.id,
        "Réponse non remise au correspondant",
        case_id=sent.case_id,
        after={"recipient": recipient},
    )


def ignored_reason(message: email.message.Message, mailbox: models.Mailbox) -> str | None:
    """Why an incoming message must not become, or reopen, a case; None when it may.

    An automatic sender that attaches a document is kept: invoices often come from an
    accounting tool. MailPilot still never answers it."""
    if _bounce(message):
        return "bounce"
    if parseaddr(message.get("From", ""))[1].lower() == mailbox.email_address.lower():
        return "own_message"
    if message.get("Auto-Submitted", "no").lower() == "auto-replied":
        return "automatic_reply"
    if _automatic(message, mailbox) and not _has_document(message):
        return "notification"
    return None


DEFAULT_RESPONSE_TEMPLATES = {
    "acknowledgement": {
        "subject": "[{{reference}}] Accusé de réception",
        "body": (
            "Bonjour,\n\nNous avons bien reçu votre demande sous la référence "
            "{{reference}}.\n\nCordialement,"
        ),
    },
    "incomplete": {
        "subject": "[{{reference}}] Informations complémentaires requises",
        "body": (
            "Bonjour,\n\nAfin de compléter votre dossier, merci de nous transmettre : "
            "{{missing_fields}}.{{comment}}\n\nRépondez directement à ce message afin de "
            "conserver le même dossier.\n\nCordialement,"
        ),
    },
    "complete": {
        "subject": "[{{reference}}] Dossier complet",
        "body": (
            "Bonjour,\n\nVotre dossier {{reference}} est complet et passe à l’étape "
            "d’analyse.\n\nCordialement,"
        ),
    },
    "off_topic": {
        "subject": "Votre message n’a pas été traité",
        "body": (
            "Bonjour,\n\nVotre message n’a pas été traité : nous n’y avons pas trouvé les "
            "informations attendues pour ouvrir un dossier.\n\nPour ouvrir un dossier, "
            "répondez à ce message avec : {{missing_fields}}.\n\nCordialement,"
        ),
    },
    "rejected": {
        "subject": "[{{reference}}] Votre dossier n’a pas pu être accepté",
        "body": (
            "Bonjour,\n\nAprès examen, nous ne pouvons pas donner suite à votre dossier "
            "{{reference}}.\n\n{{reason}}\n\nCordialement,"
        ),
    },
    "warning": {
        "subject": "[{{reference}}] Vérification complémentaire requise",
        "body": (
            "Bonjour,\n\nUne vérification complémentaire est nécessaire pour le dossier "
            "{{reference}} : {{missing_fields}}.{{comment}}\n\nCordialement,"
        ),
    },
}


def auto_reply_key(
    case_id: str,
    missing: list[str],
    notification_type: str = "incomplete",
) -> str:
    canonical = "|".join(sorted({value.strip().casefold() for value in missing if value.strip()}))
    return hashlib.sha256(f"{notification_type}|{case_id}|{canonical}".encode()).hexdigest()


def queue_completion_notice(case: models.Case, user_id: str) -> bool:
    """Tell the correspondent their case is settled, after a person approved it."""
    if not case.mailbox_id:
        return False
    from .workers import request_missing_information

    request_missing_information.delay(case.id, [], user_id, None, "complete")
    return True


def queue_rejection_notice(case: models.Case, user_id: str, message: str) -> bool:
    """Tell the correspondent their case was refused, in the reviewer's own words."""
    if not case.mailbox_id or not message.strip():
        return False
    from .workers import request_missing_information

    request_missing_information.delay(case.id, [], user_id, message.strip(), "rejected")
    return True


def signed(db: Session, organization_id: str, body: str) -> str:
    """Put the organization's name under a closing formula left without one.

    The shipped replies end on « Cordialement, » and nothing else, so a correspondent could
    not tell who was writing. A reply whose author already signed it is left as it is.
    """
    stripped = body.rstrip()
    if not stripped.endswith(","):
        return body
    organization = db.get(models.Organization, organization_id)
    name = (organization.name if organization else "").strip()
    return f"{stripped}\n{name}" if name else body


def render_response_template(
    template: dict[str, str],
    case: models.Case,
    missing: list[str],
    comment: str | None,
) -> tuple[str, str]:
    values = {
        "reference": case.external_reference,
        "missing_fields": ", ".join(sorted(missing)),
        "comment": f"\n\nPrécision : {comment}" if comment else "",
        "reason": comment or "",
        "sender_email": case.sender_email,
        "case_title": case.title,
    }

    def render(value: str) -> str:
        for key, replacement in values.items():
            value = value.replace(f"{{{{{key}}}}}", replacement)
            value = value.replace(f"{{{{ {key} }}}}", replacement)
        return value

    return render(template["subject"]), render(template["body"])


def test_connections(
    host: str,
    port: int,
    smtp_host: str | None,
    smtp_port: int,
    username: str,
    password: str,
    use_tls: bool,
    smtp_security: str = "auto",
) -> dict:
    """Authenticate against both configured protocols without fetching or sending a message."""
    try:
        imap = (
            imaplib.IMAP4_SSL(host, port, timeout=15)
            if use_tls
            else imaplib.IMAP4(host, port, timeout=15)
        )
        imap.login(username, password)
        imap.logout()
        smtp_target = smtp_host or host
        with _smtp_login(smtp_target, smtp_port, username, password, smtp_security):
            pass
        return {"ok": True, "message": "Connexion IMAP et SMTP validée."}
    except Exception as exc:
        return {
            "ok": False,
            "message": "Connexion impossible. Vérifiez les hôtes, ports et identifiants.",
            "technical_detail": str(exc)[:300],
        }


def diagnose_connections(
    host: str,
    port: int,
    smtp_host: str | None,
    smtp_port: int,
    username: str,
    password: str,
    use_tls: bool,
    smtp_security: str = "auto",
    provider: str = "custom",
) -> dict:
    """Authenticate each protocol independently and return safe, actionable diagnostics."""

    from .mailboxes.providers import diagnostic_suggestion

    def message(exc: Exception, service: str) -> tuple[str, str]:
        detail = str(exc).lower()
        if "authentication" in detail or "login" in detail or "username" in detail:
            safe_message = "Identifiant ou mot de passe applicatif refusé."
        elif "timed out" in detail or "timeout" in detail:
            safe_message = "Le serveur ne répond pas : vérifiez l’hôte, le port et votre réseau."
        elif "ssl" in detail or "tls" in detail:
            safe_message = "La sécurité TLS ne correspond pas au port configuré."
        else:
            safe_message = "Connexion au serveur impossible. Vérifiez l’hôte et le port."
        return safe_message, diagnostic_suggestion(provider, service)

    checks = []
    try:
        imap = (
            imaplib.IMAP4_SSL(host, port, timeout=15)
            if use_tls
            else imaplib.IMAP4(host, port, timeout=15)
        )
        imap.login(username, password)
        imap.logout()
        checks.append(
            {"service": "IMAP", "ok": True, "message": "Connexion et authentification réussies."}
        )
    except Exception as exc:
        safe_message, suggestion = message(exc, "IMAP")
        checks.append(
            {
                "service": "IMAP",
                "ok": False,
                "message": safe_message,
                "suggestion": suggestion,
            }
        )
    try:
        with _smtp_login(smtp_host or host, smtp_port, username, password, smtp_security):
            pass
        checks.append(
            {"service": "SMTP", "ok": True, "message": "Connexion et authentification réussies."}
        )
    except Exception as exc:
        safe_message, suggestion = message(exc, "SMTP")
        checks.append(
            {
                "service": "SMTP",
                "ok": False,
                "message": safe_message,
                "suggestion": suggestion,
            }
        )
    ok = all(check["ok"] for check in checks)
    return {
        "ok": ok,
        "message": "Connexion IMAP et SMTP validée."
        if ok
        else "Une ou plusieurs vérifications ont échoué.",
        "checks": checks,
    }


def ingest_raw_message(
    db: Session,
    mailbox: models.Mailbox,
    raw: bytes,
    provider_uid: int | None = None,
) -> tuple[models.Case | None, bool]:
    """Persist one RFC 822 message through the same path used by IMAP and demos."""
    msg = email.message_from_bytes(raw)
    message_id = msg.get(
        "Message-ID",
        f"raw-{hashlib.sha256(raw).hexdigest()[:24]}",
    )
    content_hash = hashlib.sha256(raw).hexdigest()
    duplicate = db.scalar(
        select(models.EmailMessage).where(
            models.EmailMessage.mailbox_id == mailbox.id,
            (models.EmailMessage.provider_message_id == message_id)
            | (models.EmailMessage.content_hash == content_hash)
            | (
                (models.EmailMessage.provider_uid == provider_uid)
                if provider_uid is not None
                else (models.EmailMessage.provider_message_id == message_id)
            ),
        )
    )
    if duplicate:
        return db.get(models.Case, duplicate.case_id), False

    reason = ignored_reason(msg, mailbox)
    if reason:
        if reason == "bounce":
            _record_bounce(db, mailbox, msg)
        audit(
            db,
            mailbox.organization_id,
            "email_ignored",
            "mailbox",
            mailbox.id,
            "E-mail automatique écarté, sans dossier",
            after={
                "reason": reason,
                "subject": _header(msg.get("Subject"))[:200],
                "sender": parseaddr(msg.get("From", ""))[1][:320],
            },
        )
        return None, False

    sender_name, sender = parseaddr(msg.get("From", ""))
    subject = _header(msg.get("Subject"), "(sans objet)")
    case = find_case_for_email(
        db,
        mailbox.organization_id,
        msg.get("X-GM-THRID"),
        msg.get("In-Reply-To"),
        msg.get("References"),
        sender,
        subject,
    )
    case = keep_examples_apart(db, case, mailbox)
    if not case:
        if not mailbox.case_type_id:
            return None, False
        case = models.Case(
            organization_id=mailbox.organization_id,
            case_type_id=mailbox.case_type_id,
            mailbox_id=mailbox.id,
            external_reference=create_reference(db, mailbox.organization_id),
            title=subject,
            sender_email=sender,
            sender_name=_header(sender_name) or None,
            email_thread_identifier=msg.get("X-GM-THRID"),
            # Several case types on this mailbox: the first one stands in until the AI
            # engine, or a person, has chosen.
            type_choice=routing.TO_CHOOSE if routing.several(db, mailbox) else None,
        )
        db.add(case)
        db.flush()
        audit(
            db,
            mailbox.organization_id,
            "case_created",
            "case",
            case.id,
            "Dossier créé depuis un e-mail",
            case_id=case.id,
        )

    incoming = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        provider_message_id=message_id,
        provider_uid=provider_uid,
        content_hash=content_hash,
        provider_thread_id=msg.get("X-GM-THRID"),
        internet_message_id=message_id,
        in_reply_to=msg.get("In-Reply-To"),
        references_header=msg.get("References"),
        sender=sender,
        recipients=[address for _, address in getaddresses(msg.get_all("To", [])) if address],
        cc=[address for _, address in getaddresses(msg.get_all("Cc", [])) if address],
        subject=subject,
        body_text=_text(msg),
        body_html=_html(msg),
        direction="inbound",
        raw_headers={name: _header(value) for name, value in msg.items()},
        processing_status="received",
    )
    db.add(incoming)
    db.flush()

    settings_row = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == mailbox.organization_id
        )
    )
    maximum = (settings_row.attachment_max_size_mb if settings_row else 15) * 1024 * 1024
    for part in msg.walk():
        filename = part.get_filename()
        if not filename:
            continue
        attachment_data = _bytes_payload(part)
        digest = hashlib.sha256(attachment_data).hexdigest()
        existing = db.scalar(
            select(models.Attachment).where(
                models.Attachment.case_id == case.id,
                models.Attachment.sha256 == digest,
            )
        )
        if existing:
            audit(
                db,
                mailbox.organization_id,
                "attachment_duplicate",
                "attachment",
                existing.id,
                "Pièce jointe déjà présente dans le dossier",
                case_id=case.id,
                after={"sha256": digest},
            )
            continue
        inspection = inspect_file(
            attachment_data,
            filename,
            part.get_content_type(),
            maximum,
        )
        if inspection.status == "rejected":
            audit(
                db,
                mailbox.organization_id,
                "attachment_rejected",
                "attachment",
                digest,
                "Pièce jointe refusée avant stockage",
                case_id=case.id,
                after={
                    "filename": inspection.filename,
                    "reason": inspection.reason,
                    "size": len(attachment_data),
                },
            )
            continue
        prefix = "quarantine" if inspection.status == "quarantined" else "cases"
        key = f"{mailbox.organization_id}/{prefix}/{case.id}/{digest}-{inspection.filename}"
        put(key, attachment_data, inspection.detected_mime)
        attachment = models.Attachment(
            email_message_id=incoming.id,
            case_id=case.id,
            filename=inspection.filename,
            mime_type=inspection.detected_mime,
            size=len(attachment_data),
            storage_key=key,
            sha256=digest,
            extraction_status=inspection.status,
            metadata_={
                "declared_mime": part.get_content_type(),
                "security_reason": inspection.reason,
                "antivirus_status": "pending" if inspection.accepted else "not_scanned",
            },
        )
        db.add(attachment)
        db.flush()
        audit(
            db,
            mailbox.organization_id,
            "attachment_quarantined"
            if inspection.status == "quarantined"
            else "attachment_secured",
            "attachment",
            attachment.id,
            "Pièce jointe mise en quarantaine"
            if inspection.status == "quarantined"
            else "Pièce jointe contrôlée avant stockage",
            case_id=case.id,
            after={
                "filename": inspection.filename,
                "detected_mime": inspection.detected_mime,
                "reason": inspection.reason,
            },
        )
    validate_case(db, case)
    audit(
        db,
        mailbox.organization_id,
        "email_received",
        "email",
        incoming.id,
        "E-mail entrant rattaché",
        case_id=case.id,
    )
    return case, True


MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def first_sync_criteria(connected: datetime) -> str:
    """IMAP only filters by day: take from the day before, the exact time is checked on
    each message (the server's day may not be the UTC one)."""
    day = connected - timedelta(days=1)
    return f"SINCE {day.day:02d}-{MONTHS[day.month - 1]}-{day.year}"


def received_before(payload: list[Any], moment: float) -> bool:
    """Whether the server received this fetched message before ``moment`` (epoch)."""
    for item in payload:
        head = item[0] if isinstance(item, tuple) else item
        parsed = imaplib.Internaldate2tuple(head) if isinstance(head, bytes) else None
        if parsed:
            return time.mktime(parsed) < moment
    return False


def sync_mailbox(mailbox_id: str) -> int:
    db = SessionLocal()
    mailbox = db.get(models.Mailbox, mailbox_id)
    # The examples' inbox is never collected, whatever its status came to say.
    if not mailbox or mailbox.is_example:
        db.close()
        return 0
    started = time.perf_counter()
    client: imaplib.IMAP4 | None = None
    processed = 0
    processed_case_ids: set[str] = set()
    try:
        if not mailbox.case_type_id:
            # Reading now would drop every message: there is no kind of case to open.
            # They stay in the mailbox and are read once a type is chosen.
            mailbox.last_sync_message_count = 0
            mailbox.last_sync_error = (
                "Aucun type de dossier n’est associé à cette boîte : les e-mails ne sont "
                "pas relevés."
            )
            db.commit()
            return 0
        # MailPilot works from the day a mailbox is connected. Reading its past would
        # open a case, and send an answer, for every old message it holds.
        connected_at = calendar.timegm(mailbox.created_at.timetuple())
        if mailbox.auth_mode == "oauth":
            from .oauth.providers import provider_of
            from .oauth.service import access_token

            token, connection = access_token(db, mailbox.id)
            provider = provider_of(db, connection)
            cursor = str(
                calendar.timegm(mailbox.last_sync_at.timetuple())
                if mailbox.last_sync_at
                else connected_at
            )
            for oauth_raw in provider.messages(token, cursor, mailbox.sync_batch_size):
                case, created = ingest_raw_message(db, mailbox, oauth_raw)
                if created and case:
                    processed += 1
                    processed_case_ids.add(case.id)
        else:
            password = cipher().decrypt(mailbox.encrypted_password.encode()).decode()
            client = (
                imaplib.IMAP4_SSL(mailbox.host, mailbox.port)
                if mailbox.use_tls
                else imaplib.IMAP4(mailbox.host, mailbox.port)
            )
            client.login(mailbox.username, password)
            status, _ = client.select(mailbox.imap_folder)
            if status != "OK":
                raise RuntimeError(f"Dossier IMAP inaccessible : {mailbox.imap_folder}")
            first = not mailbox.last_uid_processed
            criteria = (
                first_sync_criteria(mailbox.created_at)
                if first
                else f"UID {(mailbox.last_uid_processed or 0) + 1}:*"
            )
            _, data = client.uid("search", cast(Any, None), criteria)
            for raw_uid in data[0].split()[: mailbox.sync_batch_size]:
                uid = int(raw_uid)
                if uid <= (mailbox.last_uid_processed or 0):
                    continue  # "N:*" always returns the last message, even an old one
                _, payload = client.uid("fetch", raw_uid, "(INTERNALDATE RFC822)")
                raw = next((x[1] for x in payload if isinstance(x, tuple)), None)
                if not raw:
                    continue
                if first and received_before(payload, connected_at):
                    mailbox.last_uid_processed = uid
                    continue
                case, created = ingest_raw_message(db, mailbox, raw, provider_uid=uid)
                mailbox.last_uid_processed = uid
                if not created or not case:
                    continue
                processed += 1
                processed_case_ids.add(case.id)
        mailbox.status = "connected"
        mailbox.last_sync_at = utcnow()
        mailbox.last_sync_duration_ms = round((time.perf_counter() - started) * 1000, 2)
        mailbox.last_sync_message_count = processed
        mailbox.last_sync_error = None
        db.commit()
        from .workers import run_pipeline

        from .pipeline import create_execution

        for case_id in processed_case_ids:
            # The execution exists before the task: given back by a dead worker, the task
            # carries on with this one instead of starting another from the beginning.
            opened = db.get(models.Case, case_id)
            if opened:
                execution = create_execution(db, opened)
                db.commit()
                run_pipeline.delay(case_id, execution.id)
    except Exception as exc:
        db.rollback()
        failed_mailbox = db.get(models.Mailbox, mailbox_id)
        if failed_mailbox:
            failed_mailbox.status = "failed"
            failed_mailbox.last_sync_at = utcnow()
            failed_mailbox.last_sync_duration_ms = round((time.perf_counter() - started) * 1000, 2)
            failed_mailbox.last_sync_message_count = processed
            failed_mailbox.last_sync_error = str(exc)[:1000]
            db.commit()
        raise
    finally:
        try:
            if client:
                client.logout()
        except Exception:
            pass
        db.close()
    return processed


def send_missing_information(
    db,
    mailbox: models.Mailbox,
    case: models.Case,
    missing: list[str],
    requested_by: str | None = None,
    comment: str | None = None,
    notification_type: str = "incomplete",
    resumed: bool = False,
    key: str | None = None,
) -> dict:
    """Write to the correspondent, once at most for a given content.

    ``key`` replaces the usual one where "once" is counted otherwise than per case.

    ``resumed`` is said by the treatment that takes a step up again after its worker
    died: a message it finds written down and never confirmed is then its own, cut short.
    From anyone else such a message is simply being sent by another worker.
    """
    missing = sorted({value.strip() for value in missing if value.strip()})
    if not missing and notification_type in {"incomplete", "warning"}:
        return {"status": "skipped", "reason": "nothing_missing"}
    if notification_type not in DEFAULT_RESPONSE_TEMPLATES:
        return {"status": "skipped", "reason": "unknown_notification_type"}
    key = key or auto_reply_key(case.id, missing, notification_type)
    existing = db.scalar(
        select(models.EmailMessage).where(models.EmailMessage.idempotency_key == key)
    )
    if existing:
        if existing.send_status == "queued" and resumed:
            # Written down, never confirmed: the worker died while this message was
            # leaving. It may have left; it is not sent again.
            existing.send_status = "failed"
            existing.processing_status = "failed"
            existing.send_error = (
                "Envoi interrompu : le message est peut-être parti, il n’a pas été renvoyé."
            )
            audit(
                db,
                case.organization_id,
                "information_request_failed",
                "email",
                existing.id,
                "Envoi interrompu, non renvoyé",
                case_id=case.id,
                user_id=requested_by,
            )
            db.commit()
            return {"status": "skipped", "reason": "interrupted", "message_id": existing.id}
        return {"status": "skipped", "reason": "duplicate", "message_id": existing.id}
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == case.organization_id
        )
    )
    # The limit stops two robots from answering each other for ever, so it counts the
    # reminders. The closing notice cannot loop: its key lets it out once per case.
    closing = notification_type in {"complete", "rejected"}
    maximum = org_settings.max_auto_replies_per_case if org_settings else 1
    if not closing and case.auto_reply_count >= maximum:
        return {"status": "skipped", "reason": "limit_reached"}
    latest = db.scalar(
        select(models.EmailMessage)
        .where(models.EmailMessage.case_id == case.id, models.EmailMessage.direction == "inbound")
        .order_by(models.EmailMessage.received_at.desc())
    )
    if not requested_by and latest:
        headers = {str(k).lower(): str(v) for k, v in (latest.raw_headers or {}).items()}
        sender = latest.sender.lower()
        if (
            headers.get("auto-submitted", "no").lower() != "no"
            or headers.get("precedence", "").lower() in {"bulk", "junk", "list"}
            or sender.startswith(("no-reply", "noreply"))
            or sender == mailbox.email_address.lower()
        ):
            return {"status": "skipped", "reason": "automatic_sender"}
    case_type = db.get(models.CaseType, case.case_type_id)
    configured = (case_type.response_templates or {}).get(notification_type) if case_type else None
    template = (
        configured
        if isinstance(configured, dict) and configured.get("subject") and configured.get("body")
        else DEFAULT_RESPONSE_TEMPLATES[notification_type]
    )
    provider_id = make_msgid(domain=mailbox.email_address.split("@")[-1])
    subject, body = render_response_template(template, case, missing, comment)
    body = signed(db, case.organization_id, body)
    outbound = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        provider_message_id=provider_id,
        provider_thread_id=case.email_thread_identifier,
        internet_message_id=provider_id,
        in_reply_to=latest.internet_message_id if latest else None,
        references_header=latest.references_header if latest else None,
        sender=mailbox.email_address,
        recipients=[case.sender_email],
        subject=subject,
        body_text=body,
        direction="outbound",
        raw_headers={
            "Auto-Submitted": "auto-generated",
            "X-MailPilot-Case": case.external_reference,
        },
        processing_status="queued",
        send_status="queued",
        idempotency_key=key,
    )
    db.add(outbound)
    # Kept before the message leaves: whoever comes back after a dead worker finds its key
    # and does not write to the correspondent a second time.
    db.commit()
    msg = SMTPMessage()
    msg["From"] = mailbox.email_address
    msg["To"] = case.sender_email
    msg["Subject"] = subject
    msg["Message-ID"] = provider_id
    msg["Auto-Submitted"] = "auto-generated"
    msg["X-MailPilot-Case"] = case.external_reference
    if latest and latest.internet_message_id:
        msg["In-Reply-To"] = latest.internet_message_id
    msg.set_content(body)
    try:
        if mailbox.auth_mode == "oauth":
            from .oauth.providers import provider_of
            from .oauth.service import access_token

            token, connection = access_token(db, mailbox.id)
            provider_of(db, connection).send(token, msg)
        else:
            password = cipher().decrypt(mailbox.encrypted_password.encode()).decode()
            with _smtp_login(
                mailbox.smtp_host or mailbox.host,
                mailbox.smtp_port,
                mailbox.username,
                password,
                mailbox.smtp_security,
            ) as client:
                client.send_message(msg)
        outbound.send_status = "sent"
        outbound.processing_status = "sent"
        outbound.send_error = None
        outbound.sent_at = utcnow()
        # The off-topic notice has a stricter limit of its own (once per sender and per
        # day); it does not use up the reminders of a case a person later says is real.
        if not closing and notification_type != "off_topic":
            case.auto_reply_count += 1
        case.last_auto_reply_at = outbound.sent_at
        event_type = {
            "warning": "warning_sent",
            "complete": "completion_notice_sent",
            "rejected": "rejection_notice_sent",
            "acknowledgement": "acknowledgement_sent",
            "off_topic": "off_topic_notice_sent",
        }.get(notification_type, "information_request_sent")
        audit(
            db,
            case.organization_id,
            event_type,
            "email",
            outbound.id,
            "Réponse fournisseur envoyée",
            case_id=case.id,
            user_id=requested_by,
            after={"fields": missing, "notification_type": notification_type},
        )
        db.commit()
        return {"status": "sent", "message_id": outbound.id}
    except Exception as exc:
        outbound.send_status = "failed"
        outbound.processing_status = "failed"
        outbound.send_error = str(exc)[:1000]
        audit(
            db,
            case.organization_id,
            "information_request_failed",
            "email",
            outbound.id,
            "Échec de la demande de complément",
            case_id=case.id,
            user_id=requested_by,
        )
        db.commit()
        return {"status": "failed", "message_id": outbound.id, "reason": "smtp_error"}


def send_system_message(
    db: Session, mailbox: models.Mailbox, recipients: list[str], subject: str, body: str
) -> None:
    """Send an administrative notice, tied to no case, through the organization's mailbox."""
    message = SMTPMessage()
    message["From"] = mailbox.email_address
    message["To"] = ", ".join(recipients)
    message["Subject"] = subject
    message["Message-ID"] = make_msgid(domain=mailbox.email_address.split("@")[-1])
    message["Auto-Submitted"] = "auto-generated"
    message.set_content(body)
    if mailbox.auth_mode == "oauth":
        from .oauth.providers import provider_of
        from .oauth.service import access_token

        token, connection = access_token(db, mailbox.id)
        provider_of(db, connection).send(token, message)
        return
    password = cipher().decrypt(mailbox.encrypted_password.encode()).decode()
    with _smtp_login(
        mailbox.smtp_host or mailbox.host,
        mailbox.smtp_port,
        mailbox.username,
        password,
        mailbox.smtp_security,
    ) as client:
        client.send_message(message)


def send_portal_notification(
    db: Session,
    mailbox: models.Mailbox,
    case: models.Case,
    recipient: str,
    subject: str,
    body: str,
    idempotency_key: str,
    event_type: str,
) -> dict[str, str]:
    existing = db.scalar(
        select(models.EmailMessage).where(models.EmailMessage.idempotency_key == idempotency_key)
    )
    if existing:
        return {"status": "skipped", "reason": "duplicate", "message_id": existing.id}
    body = signed(db, case.organization_id, body)
    provider_id = make_msgid(domain=mailbox.email_address.split("@")[-1])
    outbound = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        provider_message_id=provider_id,
        provider_thread_id=case.email_thread_identifier,
        internet_message_id=provider_id,
        sender=mailbox.email_address,
        recipients=[recipient],
        subject=subject,
        body_text="Notification du portail externe (contenu sensible masqué).",
        direction="outbound",
        raw_headers={
            "Auto-Submitted": "auto-generated",
            "X-MailPilot-Case": case.external_reference,
        },
        processing_status="queued",
        send_status="queued",
        idempotency_key=idempotency_key,
    )
    db.add(outbound)
    db.flush()
    message = SMTPMessage()
    message["From"] = mailbox.email_address
    message["To"] = recipient
    message["Subject"] = subject
    message["Message-ID"] = provider_id
    message["Auto-Submitted"] = "auto-generated"
    message["X-MailPilot-Case"] = case.external_reference
    message.set_content(body)
    try:
        if mailbox.auth_mode == "oauth":
            from .oauth.providers import provider_of
            from .oauth.service import access_token

            token, connection = access_token(db, mailbox.id)
            provider_of(db, connection).send(token, message)
        else:
            password = cipher().decrypt(mailbox.encrypted_password.encode()).decode()
            with _smtp_login(
                mailbox.smtp_host or mailbox.host,
                mailbox.smtp_port,
                mailbox.username,
                password,
                mailbox.smtp_security,
            ) as client:
                client.send_message(message)
        outbound.send_status = "sent"
        outbound.processing_status = "sent"
        outbound.sent_at = utcnow()
        audit(
            db,
            case.organization_id,
            event_type,
            "email",
            outbound.id,
            "Notification du portail externe envoyée",
            case_id=case.id,
        )
        db.commit()
        return {"status": "sent", "message_id": outbound.id}
    except Exception as exc:
        outbound.send_status = "failed"
        outbound.processing_status = "failed"
        outbound.send_error = str(exc)[:1000]
        audit(
            db,
            case.organization_id,
            f"{event_type}_failed",
            "email",
            outbound.id,
            "Échec de la notification du portail externe",
            case_id=case.id,
        )
        db.commit()
        return {"status": "failed", "message_id": outbound.id}
