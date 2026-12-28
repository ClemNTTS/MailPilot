import sys

from celery import Celery
from .database import settings

celery_app = Celery("mailpilot", broker=settings.redis_url, backend=settings.redis_url)
celery_app.conf.update(
    # No task runs forever: it is told to stop, then killed a minute later.
    task_soft_time_limit=settings.task_time_limit_seconds,
    task_time_limit=settings.task_time_limit_seconds + 60,
    # A worker takes one task at a time: none waits in the memory of a worker that dies.
    worker_prefetch_multiplier=1,
    # A task acknowledged only once done (REPLAYED below) and lost with its worker is
    # handed out again after this long.
    broker_transport_options={"visibility_timeout": settings.task_redelivery_after_seconds},
)
if settings.task_redelivery_after_seconds != settings.task_redelivery_seconds:
    print(
        f"TASK_REDELIVERY_SECONDS={settings.task_redelivery_seconds} est plus court qu'une "
        f"tâche ne peut durer (TASK_TIME_LIMIT_SECONDS={settings.task_time_limit_seconds}) : "
        f"{settings.task_redelivery_after_seconds} secondes sont appliquées, pour qu'un "
        "travail encore en cours ne soit pas lancé une seconde fois.",
        file=sys.stderr,
    )
# For the tasks that find what they already did and go on: acknowledged once done, so a
# worker that dies gives them back. The treatment of a case is one of them: its steps are
# recorded, and the answer it sends is written down before it leaves, so it leaves once
# at most. The others can send an e-mail or call somebody else's system with nothing to
# tell them it was done; they are acknowledged on receipt and run once at most.
REPLAYED = {"acks_late": True, "reject_on_worker_lost": True}
celery_app.conf.beat_schedule = {
    "sync-mailboxes": {"task": "app.workers.sync_mailboxes", "schedule": 300.0},
    "refresh-exceptions": {
        "task": "app.workers.refresh_operational_exceptions",
        "schedule": 60.0,
    },
    "apply-retention": {"task": "app.workers.apply_retention_policy", "schedule": 86400.0},
    "announce-new-version": {"task": "app.workers.announce_new_version", "schedule": 21600.0},
    "report-backup-failure": {"task": "app.workers.report_backup_failure", "schedule": 3600.0},
    "deliver-integration-events": {
        "task": "app.workers.deliver_pending_integration_events",
        "schedule": 60.0,
    },
}


@celery_app.task
def announce_new_version():
    from . import updates
    from .database import SessionLocal, settings
    from .mail import send_system_message

    if not settings.update_check_enabled or settings.extraction_provider == "deterministic":
        return {"status": "disabled"}
    db = SessionLocal()
    try:
        return {
            "notified": updates.notify_administrators(
                db,
                updates.latest_release(),
                updates.current_version(),
                send_system_message,
                self_update=updates._self_update()["available"],
            )
        }
    finally:
        db.close()


@celery_app.task
def report_backup_failure():
    import time
    from pathlib import Path

    from . import backups
    from .database import SessionLocal, settings
    from .mail import send_system_message

    state = backups.backup_state(Path(settings.backup_state_directory), time.time())
    stopped = state["installed"] and state["enabled"] and not state["alive"]
    if not state["failure"] and not stopped:
        return {"status": "nothing"}
    db = SessionLocal()
    try:
        today = time.strftime("%Y-%m-%d", time.gmtime())
        return {
            "notified": backups.notify_failure(db, state, send_system_message)
            + backups.notify_stopped(db, state, today, send_system_message)
        }
    finally:
        db.close()


@celery_app.task(**REPLAYED)
def load_demonstration(user_id: str):
    """The « Charger les exemples » button: the scenarios go through the public API,
    signed in as the administrator who asked, exactly as the command line does."""
    import secrets

    import httpx

    from . import models
    from .database import SessionLocal
    from .demo import loader
    from .security import token
    from .services import audit

    db = SessionLocal()
    try:
        user = db.get(models.User, user_id)
        if not user:
            return {"status": "failed"}
        args = loader.parse_args(
            [],
            {
                "api": settings.internal_api_url,
                "email": user.email,
                "local_mailpit": True,
                "wait": 300,
            },
        )
        # Long enough for six e-mails on a slow local model.
        session = {
            "access_token": token(user.id, "access", 120),
            "csrf_token": secrets.token_urlsafe(24),
        }
        try:
            code = loader.load(args, session=session, with_accounts=False)
            detail = (
                None if code == 0 else "Les fichiers d’exemple sont absents de cette installation."
            )
        except (RuntimeError, httpx.HTTPError) as failure:
            detail = str(failure) or type(failure).__name__
        except Exception as failure:
            detail = type(failure).__name__
        audit(
            db,
            user.organization_id,
            "demo_load_failed" if detail else "demo_loaded",
            "organization",
            user.organization_id,
            f"Chargement des exemples interrompu : {detail}" if detail else "Exemples chargés",
            user_id=user.id,
        )
        db.commit()
        return {"status": "failed" if detail else "done"}
    finally:
        db.close()


# Several gigabytes on a slow line: longer than anything else.
@celery_app.task(soft_time_limit=4 * 3600, time_limit=4 * 3600 + 60)
def pull_local_model(organization_id: str, base_url: str, model: str):
    from .config import ai_service
    from .config.ai_router import set_pull_status

    try:
        ai_service.pull_local_model(base_url, model)
    except Exception as error:
        detail = (
            str(error) if isinstance(error, ai_service.AIServiceError) else type(error).__name__
        )
        set_pull_status(organization_id, model, "failed", detail)
        return {"status": "failed", "model": model}
    set_pull_status(organization_id, model, "done")
    return {"status": "done", "model": model}


@celery_app.task
def deliver_integration_event(delivery_id: str):
    from .database import SessionLocal
    from .integrations.service import deliver
    from .models import IntegrationDelivery

    db = SessionLocal()
    try:
        delivery = db.get(IntegrationDelivery, delivery_id)
        if not delivery:
            return {"status": "missing"}
        # ``deliver`` claims the row first: if the periodic task or a manual retry already
        # holds it, nothing is sent here. It commits the outcome itself.
        deliver(db, delivery)
        return {"status": delivery.status, "delivery_id": delivery.id}
    finally:
        db.close()


@celery_app.task
def deliver_pending_integration_events():
    from datetime import timedelta

    from sqlalchemy import and_, or_, select
    from .database import SessionLocal, utcnow
    from .integrations.service import (
        MAX_ATTEMPTS,
        STALE_SENDING_MINUTES,
        TEST_EVENT,
        abandon_stale,
        deliver,
    )
    from .models import IntegrationDelivery

    db = SessionLocal()
    try:
        # A worker that died mid-send left its delivery in "sending": past the delay it is
        # failed for good (no attempt left, or a test) or picked up again below.
        abandon_stale(db)
        stale = utcnow() - timedelta(minutes=STALE_SENDING_MINUTES)
        ids = db.scalars(
            select(IntegrationDelivery.id)
            .where(
                or_(
                    IntegrationDelivery.status.in_(["queued", "failed"]),
                    and_(
                        IntegrationDelivery.status == "sending",
                        IntegrationDelivery.updated_at < stale,
                    ),
                ),
                IntegrationDelivery.attempt_count < MAX_ATTEMPTS,
                # A connection test is answered on the spot: never replayed.
                IntegrationDelivery.event_type != TEST_EVENT,
            )
            .order_by(IntegrationDelivery.created_at)
            .limit(100)
        ).all()
        processed = 0
        for delivery_id in ids:
            # One delivery at a time: a document that cannot be generated or a receiver
            # that fails must not hold back or undo the others.
            try:
                item = db.get(IntegrationDelivery, delivery_id)
                if item:
                    # The claim inside ``deliver`` decides: a row another worker took
                    # since the query above is left alone.
                    deliver(db, item)
                    processed += 1
            except Exception:
                db.rollback()
        return {"processed": processed}
    finally:
        db.close()


@celery_app.task
def refresh_operational_exceptions():
    from .database import SessionLocal
    from .exceptions.service import refresh_organization
    from .models import Organization

    db = SessionLocal()
    try:
        organizations = [row[0] for row in db.query(Organization.id).all()]
        created = {
            organization_id: refresh_organization(db, organization_id)
            for organization_id in organizations
        }
        db.commit()
        return {"organizations": len(organizations), "created": created}
    finally:
        db.close()


@celery_app.task
def sync_mailboxes():
    from .database import SessionLocal
    from .models import Mailbox

    db = SessionLocal()
    try:
        ids = [
            row[0]
            for row in db.query(Mailbox.id)
            .filter(
                Mailbox.sync_enabled.is_(True),
                Mailbox.status.in_(["connected", "connected_simulated"]),
            )
            .all()
        ]
        tasks = [sync_one_mailbox.delay(mailbox_id).id for mailbox_id in ids]
        return {"queued": len(tasks), "task_ids": tasks}
    finally:
        db.close()


@celery_app.task(
    autoretry_for=(Exception,), retry_backoff=True, retry_jitter=True, max_retries=3, **REPLAYED
)
def sync_one_mailbox(mailbox_id: str):
    from .mail import sync_mailbox
    from redis import Redis

    lock = Redis.from_url(settings.redis_url).lock(
        f"mailpilot:mailbox-sync:{mailbox_id}", timeout=240, blocking_timeout=0
    )
    if not lock.acquire(blocking=False):
        return {"processed": 0, "status": "already_running"}
    try:
        return {"processed": sync_mailbox(mailbox_id), "status": "completed"}
    finally:
        if lock.owned():
            lock.release()


@celery_app.task
def apply_retention_policy():
    from .database import SessionLocal, utcnow
    from .retention import apply_retention

    db = SessionLocal()
    try:
        return apply_retention(db, utcnow())
    finally:
        db.close()


@celery_app.task(name="app.workers.run_pipeline", **REPLAYED)
def run_pipeline(case_id: str, execution_id: str | None = None, paced: bool = False):
    from .database import SessionLocal
    from .models import Case, PipelineExecution
    from .pacing import booked, wait_for_turn
    from .pipeline import create_execution, run, superseded, waiting_delay

    db = SessionLocal()
    try:
        case = db.get(Case, case_id)
        if not case:
            return {"status": "missing"}
        execution = (
            db.get(PipelineExecution, execution_id) if execution_id else create_execution(db, case)
        )
        if not execution:
            return {"status": "missing_execution"}
        if execution.status == "waiting" and superseded(db, execution):
            return {"status": execution.status, "execution_id": execution.id}
        if execution.status in {"completed", "failed", "skipped"}:
            # Given back by a worker that died after its last write: nothing is left to
            # do, and doing it again would announce the case a second time.
            return {"status": execution.status, "execution_id": execution.id}
        if not paced:
            # One start every few seconds per organization: a burst of e-mails must not
            # push a hosted AI engine past its quota.
            wait = wait_for_turn(db, case.organization_id)
            if wait >= 1:
                db.commit()
                run_pipeline.apply_async(
                    (case_id, execution.id), {"paced": booked(wait)}, countdown=wait
                )
                return {"status": "paced", "execution_id": execution.id, "wait": round(wait)}
        result = run(db, case, execution)
        if result.status == "waiting":
            # The AI engine is busy: come back by ourselves instead of failing the case.
            run_pipeline.apply_async((case_id, result.id), countdown=waiting_delay(db, result))
        return {"status": result.status, "execution_id": result.id}
    finally:
        db.close()


@celery_app.task
def request_missing_information(
    case_id: str,
    fields: list[str],
    requested_by: str,
    comment: str | None = None,
    notification_type: str = "incomplete",
):
    from .database import SessionLocal
    from .mail import send_missing_information
    from .models import Case, Mailbox

    db = SessionLocal()
    try:
        case = db.get(Case, case_id)
        mailbox = db.get(Mailbox, case.mailbox_id) if case and case.mailbox_id else None
        if not case or not mailbox:
            return {"status": "missing"}
        return send_missing_information(
            db, mailbox, case, fields, requested_by, comment, notification_type
        )
    finally:
        db.close()


@celery_app.task
def send_portal_invitation(link_id: str, public_url: str):
    from .database import SessionLocal
    from .mail import send_portal_notification
    from .models import Case, Mailbox, PublicPortalLink

    db = SessionLocal()
    try:
        link = db.get(PublicPortalLink, link_id)
        case = db.get(Case, link.case_id) if link else None
        mailbox = db.get(Mailbox, case.mailbox_id) if case and case.mailbox_id else None
        if not link or not case or not mailbox:
            return {"status": "missing_mailbox"}
        return send_portal_notification(
            db,
            mailbox,
            case,
            link.recipient_email,
            f"[{case.external_reference}] Informations complémentaires",
            (
                "Bonjour,\n\nUn accès sécurisé a été créé pour compléter votre dossier. "
                f"Utilisez ce lien avant son expiration :\n{public_url}\n\n"
                "Ce lien est personnel et ne doit pas être transféré.\n\nCordialement,"
            ),
            f"portal-invitation:{link.id}",
            "public_portal_invitation_sent",
        )
    finally:
        db.close()


@celery_app.task
def send_portal_confirmation(submission_id: str):
    from .database import SessionLocal
    from .mail import send_portal_notification
    from .models import Case, Mailbox, PublicPortalLink, PublicPortalSubmission

    db = SessionLocal()
    try:
        submission = db.get(PublicPortalSubmission, submission_id)
        link = db.get(PublicPortalLink, submission.link_id) if submission else None
        case = db.get(Case, submission.case_id) if submission else None
        mailbox = db.get(Mailbox, case.mailbox_id) if case and case.mailbox_id else None
        if not submission or not link or not case or not mailbox:
            return {"status": "missing_mailbox"}
        return send_portal_notification(
            db,
            mailbox,
            case,
            link.recipient_email,
            f"[{case.external_reference}] Informations reçues",
            (
                "Bonjour,\n\nNous confirmons la réception des informations transmises "
                f"pour le dossier {case.external_reference}. Elles vont être vérifiées.\n\n"
                "Cordialement,"
            ),
            f"portal-confirmation:{submission.id}",
            "public_portal_confirmation_sent",
        )
    finally:
        db.close()


@celery_app.task
def generate_document(document_id: str):
    from sqlalchemy import select
    from .database import SessionLocal
    from .models import (
        Case,
        DocumentTemplate,
        ExtractedFieldValue,
        FieldDefinition,
        GeneratedDocument,
    )
    from .office import render
    from .services import audit
    from .storage import get, put

    db = SessionLocal()
    try:
        document = db.get(GeneratedDocument, document_id)
        if not document:
            return {"status": "missing"}
        case = db.get(Case, document.case_id)
        template = db.get(DocumentTemplate, document.template_id)
        if not case or not template:
            return {"status": "missing_dependency"}
        try:
            fields = db.execute(
                select(FieldDefinition, ExtractedFieldValue)
                .join(
                    ExtractedFieldValue,
                    ExtractedFieldValue.field_definition_id == FieldDefinition.id,
                )
                .where(ExtractedFieldValue.case_id == case.id)
            ).all()
            field_values = {field.key: value.display_value for field, value in fields}
            field_values.update(
                {"case.reference": case.external_reference, "case.title": case.title}
            )
            mapping = dict(template.variable_mapping or {})
            missing = [
                variable
                for variable in template.detected_variables or []
                if variable not in mapping
            ]
            if missing:
                raise ValueError(f"Variables sans mapping : {', '.join(missing)}")
            values = {
                variable: field_values.get(target, "") for variable, target in mapping.items()
            }
            document.input_snapshot = {
                "template_version": template.version,
                "mapping": mapping,
                "values": values,
            }
            output = render(get(template.storage_key), template.file_type, values)
            put(document.storage_key, output)
            document.generation_status = "completed"
            document.errors = {}
            audit(
                db,
                case.organization_id,
                "document_generated",
                "generated_document",
                document.id,
                "Document généré",
                case_id=case.id,
                user_id=document.generated_by,
                after={
                    "template_version": template.version,
                    "variable_mapping": mapping,
                    "field_keys": sorted(set(mapping.values())),
                },
            )
        except Exception as exc:
            document.generation_status = "failed"
            document.errors = {"message": str(exc)[:1000]}
            audit(
                db,
                case.organization_id,
                "document_generation_failed",
                "generated_document",
                document.id,
                "Échec de génération du document",
                case_id=case.id,
                user_id=document.generated_by,
            )
        db.commit()
        return {"status": document.generation_status, "document_id": document.id}
    finally:
        db.close()


@celery_app.task
def process_case(case_id: str):
    return {"case_id": case_id, "status": "queued"}


@celery_app.task(**REPLAYED)
def index_procedure(document_id: str):
    from .database import SessionLocal
    from .models import ProcedureDocument
    from .procedure_service import index_procedure as perform_indexing

    db = SessionLocal()
    try:
        document = db.get(ProcedureDocument, document_id)
        if not document:
            return {"status": "missing"}
        return perform_indexing(db, document)
    finally:
        db.close()


@celery_app.task
def scan_template_security(template_id: str):
    from .database import SessionLocal, settings
    from .file_security import ClamAVScanner
    from .models import DocumentTemplate
    from .services import audit
    from .storage import get

    db = SessionLocal()
    try:
        template = db.get(DocumentTemplate, template_id)
        if not template:
            return {"status": "missing"}
        if not settings.clamav_enabled:
            template.security_status = "not_enabled"
            template.security_detail = None
            db.commit()
            return {"status": "not_enabled"}
        result = ClamAVScanner(settings.clamav_host, settings.clamav_port).scan(
            get(template.storage_key)
        )
        template.security_status = result.status
        template.security_detail = result.signature or result.detail
        if result.status == "infected":
            template.status = "quarantined"
        audit(
            db,
            template.organization_id,
            "template_antivirus_scanned",
            "document_template",
            template.id,
            "Analyse antivirus du template terminée",
            after={"status": result.status},
        )
        db.commit()
        return {"status": result.status}
    finally:
        db.close()
