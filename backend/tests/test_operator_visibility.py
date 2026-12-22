"""What the operator is shown: e-mails set aside, scheduled retries, and a rejection announced."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import mail, models, workers
from app.api.dependencies import current_user
from app.database import Base, get_db
from app.main import app

START = datetime(2026, 12, 1, 9, 0, 0)
CSRF = {"x-csrf-token": "token"}
INTERNAL = "Justification interne : soupçon de fraude"
MESSAGE = "Le RIB transmis ne correspond pas à la société déclarée."


@pytest.fixture
def factory() -> sessionmaker[Session]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)


@pytest.fixture
def login(factory: sessionmaker[Session]) -> Iterator[Callable[[str], TestClient]]:
    """A client signed in as the given user; nothing is signed in until it is called."""

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def sign_in(user_id: str) -> TestClient:
        def override_user() -> models.User:
            with factory() as db:
                return db.get(models.User, user_id)

        app.dependency_overrides[current_user] = override_user
        client = TestClient(app)
        client.cookies.set("csrf_token", CSRF["x-csrf-token"])
        return client

    app.dependency_overrides[get_db] = override_db
    try:
        yield sign_in
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[tuple]:
    calls: list[tuple] = []
    monkeypatch.setattr(
        workers.request_missing_information, "delay", lambda *args: calls.append(args)
    )
    monkeypatch.setattr(workers.deliver_integration_event, "delay", lambda *args: None)
    return calls


def member(db: Session, slug: str = "acme", role: str = "admin") -> models.User:
    organization = db.scalar(select(models.Organization).where(models.Organization.slug == slug))
    if organization is None:
        organization = models.Organization(name=slug, slug=slug)
        db.add(organization)
        db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"{role}@{slug}.example",
        full_name=role,
        password_hash="x",
        role=role,
    )
    db.add(user)
    db.commit()
    return user


def mailbox(db: Session, organization_id: str, name: str = "Facturation") -> models.Mailbox:
    box = models.Mailbox(
        organization_id=organization_id,
        name=name,
        email_address="facturation@cabinet.example",
        host="imap.example",
        username="facturation@cabinet.example",
        encrypted_password="x",
    )
    db.add(box)
    db.commit()
    return box


def ignored(
    db: Session,
    organization_id: str,
    mailbox_id: str,
    minutes: int,
    payload: dict | None,
    event_type: str = "email_ignored",
) -> models.AuditEvent:
    event = models.AuditEvent(
        organization_id=organization_id,
        event_type=event_type,
        entity_type="mailbox",
        entity_id=mailbox_id,
        message="E-mail automatique écarté, sans dossier",
        new_value=payload,
        created_at=START + timedelta(minutes=minutes),
    )
    db.add(event)
    db.commit()
    return event


def case_of(
    db: Session, organization_id: str, reference: str, mailbox_id: str | None = None
) -> models.Case:
    case_type = models.CaseType(organization_id=organization_id, name="Fournisseur")
    db.add(case_type)
    db.flush()
    case = models.Case(
        organization_id=organization_id,
        case_type_id=case_type.id,
        mailbox_id=mailbox_id,
        external_reference=reference,
        title=f"Dossier {reference}",
        sender_email="lea@fournisseur.example",
    )
    db.add(case)
    db.commit()
    return case


# --- E-mails set aside -------------------------------------------------------------------


def test_ignored_emails_are_listed_newest_first_with_their_details(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id)
        old = ignored(
            db,
            admin.organization_id,
            box.id,
            0,
            {"reason": "bounce", "subject": "Delivery failure", "sender": "daemon@mx.example"},
        )
        new = ignored(
            db,
            admin.organization_id,
            box.id,
            5,
            {"reason": "notification", "subject": "Promo", "sender": "liste@lettre.example"},
        )
        # Another kind of event about the same mailbox is not an e-mail set aside.
        ignored(db, admin.organization_id, box.id, 9, {"reason": "x"}, event_type="mailbox_synced")

    response = login(admin.id).get("/api/v1/mailboxes/ignored")

    assert response.status_code == 200
    items = response.json()
    assert [item["id"] for item in items] == [new.id, old.id]
    assert set(items[0]) == {
        "id",
        "mailbox_id",
        "mailbox_name",
        "reason",
        "subject",
        "sender",
        "received_at",
    }
    assert items[0] | {"received_at": None} == {
        "id": new.id,
        "mailbox_id": box.id,
        "mailbox_name": "Facturation",
        "reason": "notification",
        "subject": "Promo",
        "sender": "liste@lettre.example",
        "received_at": None,
    }
    assert datetime.fromisoformat(items[0]["received_at"]) == START + timedelta(minutes=5)
    assert items[1]["reason"] == "bounce" and items[1]["sender"] == "daemon@mx.example"


def test_ignored_emails_stop_at_the_fifty_most_recent(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id)
        for minute in range(55):
            ignored(
                db,
                admin.organization_id,
                box.id,
                minute,
                {"reason": "notification", "subject": f"n{minute}", "sender": "a@b.example"},
            )

    items = login(admin.id).get("/api/v1/mailboxes/ignored").json()

    assert [item["subject"] for item in items] == [f"n{minute}" for minute in range(54, 4, -1)]


def test_ignored_emails_of_another_organization_are_not_listed(factory, login) -> None:
    with factory() as db:
        admin = member(db, "acme")
        stranger = member(db, "globex")
        ours = mailbox(db, admin.organization_id)
        theirs = mailbox(db, stranger.organization_id, "Achats Globex")
        ignored(db, admin.organization_id, ours.id, 0, {"reason": "bounce", "subject": "ours"})
        ignored(db, stranger.organization_id, theirs.id, 1, {"reason": "bounce", "subject": "x"})

    ours_seen = login(admin.id).get("/api/v1/mailboxes/ignored").json()
    theirs_seen = login(stranger.id).get("/api/v1/mailboxes/ignored").json()

    assert [item["subject"] for item in ours_seen] == ["ours"]
    assert [item["mailbox_name"] for item in theirs_seen] == ["Achats Globex"]


def test_an_event_naming_a_foreign_mailbox_does_not_reveal_its_name(factory, login) -> None:
    with factory() as db:
        admin = member(db, "acme")
        stranger = member(db, "globex")
        theirs = mailbox(db, stranger.organization_id, "Achats Globex")
        ignored(db, admin.organization_id, theirs.id, 0, {"reason": "bounce", "subject": "s"})

    items = login(admin.id).get("/api/v1/mailboxes/ignored").json()

    assert [item["mailbox_name"] for item in items] == ["Boîte supprimée"]


@pytest.mark.parametrize("role", ["reviewer", "operator", "viewer"])
def test_only_an_administrator_reads_the_ignored_emails(factory, login, role) -> None:
    with factory() as db:
        user = member(db, role=role)

    response = login(user.id).get("/api/v1/mailboxes/ignored")

    assert response.status_code == 403


def test_the_ignored_emails_require_a_session(factory, login) -> None:
    assert TestClient(app).get("/api/v1/mailboxes/ignored").status_code == 401


def test_a_deleted_mailbox_gets_a_fallback_name(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        ignored(db, admin.organization_id, "gone", 0, {"reason": "bounce", "subject": "Retour"})

    items = login(admin.id).get("/api/v1/mailboxes/ignored").json()

    assert items[0]["mailbox_id"] == "gone" and items[0]["mailbox_name"] == "Boîte supprimée"


def test_an_older_event_without_sender_is_listed_with_none(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id)
        ignored(db, admin.organization_id, box.id, 0, {"reason": "bounce", "subject": "Ancien"})
        ignored(db, admin.organization_id, box.id, 1, None)

    response = login(admin.id).get("/api/v1/mailboxes/ignored")

    assert response.status_code == 200
    empty, legacy = response.json()
    assert legacy["subject"] == "Ancien" and legacy["sender"] is None
    assert (empty["reason"], empty["subject"], empty["sender"]) == ("", "", None)


def test_no_ignored_email_gives_an_empty_list(factory, login) -> None:
    with factory() as db:
        admin = member(db)

    response = login(admin.id).get("/api/v1/mailboxes/ignored")

    assert response.status_code == 200 and response.json() == []


def test_ingestion_records_the_sender_of_a_message_set_aside(factory, login, monkeypatch) -> None:
    monkeypatch.setattr(mail, "put", lambda *args, **kwargs: None)
    raw = (
        "From: Mail Delivery <mailer-daemon@googlemail.com>\r\n"
        "Subject: Delivery failure\r\n\r\nBonjour"
    ).encode()
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id)
        assert mail.ingest_raw_message(db, box, raw) == (None, False)
        db.commit()
        event = db.scalar(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "email_ignored")
        )
        assert event is not None
        assert event.entity_id == box.id
        assert event.new_value == {
            "reason": "bounce",
            "subject": "Delivery failure",
            "sender": "mailer-daemon@googlemail.com",
        }

    items = login(admin.id).get("/api/v1/mailboxes/ignored").json()

    assert [(item["sender"], item["reason"], item["mailbox_name"]) for item in items] == [
        ("mailer-daemon@googlemail.com", "bounce", "Facturation")
    ]


# --- Scheduled retries -------------------------------------------------------------------


def test_the_case_list_says_which_case_has_a_retry_scheduled(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        stranger = member(db, "globex")
        waiting = case_of(db, admin.organization_id, "SUP-1")
        running = case_of(db, admin.organization_id, "SUP-2")
        idle = case_of(db, admin.organization_id, "SUP-3")
        both = case_of(db, admin.organization_id, "SUP-4")
        foreign = case_of(db, stranger.organization_id, "SUP-1")
        db.add_all(
            [
                models.PipelineExecution(case_id=waiting.id, status="waiting"),
                models.PipelineExecution(case_id=running.id, status="running"),
                models.PipelineExecution(case_id=both.id, status="failed"),
                models.PipelineExecution(case_id=both.id, status="waiting"),
                models.PipelineExecution(case_id=foreign.id, status="waiting"),
            ]
        )
        db.commit()

    response = login(admin.id).get("/api/v1/cases")

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 4
    assert {item["id"]: item["retry_scheduled"] for item in payload["items"]} == {
        waiting.id: True,
        running.id: False,
        idle.id: False,
        both.id: True,
    }
    # The flag is added to the case, it does not replace it.
    first = next(item for item in payload["items"] if item["id"] == waiting.id)
    assert first["external_reference"] == "SUP-1" and first["status"] == "received"


def test_an_empty_case_list_is_still_served(factory, login) -> None:
    with factory() as db:
        admin = member(db)
        elsewhere = case_of(db, member(db, "globex").organization_id, "SUP-9")
        db.add(models.PipelineExecution(case_id=elsewhere.id, status="waiting"))
        db.commit()

    response = login(admin.id).get("/api/v1/cases")

    assert response.status_code == 200
    assert response.json()["items"] == [] and response.json()["total"] == 0


# --- A rejection announced ---------------------------------------------------------------


def review_to_decide(
    factory: sessionmaker[Session], with_mailbox: bool = True
) -> tuple[models.User, models.Case, models.HumanReview]:
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id) if with_mailbox else None
        case = case_of(db, admin.organization_id, "SUP-2026-000042", box.id if box else None)
        review = models.HumanReview(
            case_id=case.id, reason="Contrôle", locked_by=admin.id, assigned_to=admin.id
        )
        db.add(review)
        db.commit()
        return admin, case, review


def resolve(client: TestClient, review: models.HumanReview, **body: object):
    return client.post(
        f"/api/v1/reviews/{review.id}/resolve", json={"comment": INTERNAL, **body}, headers=CSRF
    )


def test_a_rejection_with_a_message_queues_one_notice_in_the_reviewers_words(
    factory, login, queued
) -> None:
    admin, case, review = review_to_decide(factory)

    response = resolve(
        login(admin.id), review, decision="rejected", sender_message=f"  {MESSAGE}\n"
    )

    assert response.status_code == 200
    assert queued == [(case.id, [], admin.id, MESSAGE, "rejected")]
    assert INTERNAL not in str(queued)
    with factory() as db:
        assert db.get(models.Case, case.id).status == "rejected"
        assert db.get(models.HumanReview, review.id).comment == INTERNAL


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"sender_message": None},
        {"sender_message": ""},
        {"sender_message": "  \n\t "},
        {"sender_message": MESSAGE, "notify_sender": False},
    ],
    ids=["no message", "null message", "empty message", "blank message", "notice declined"],
)
def test_a_rejection_is_not_announced_without_a_message_or_against_the_reviewer(
    factory, login, queued, body
) -> None:
    admin, case, review = review_to_decide(factory)

    response = resolve(login(admin.id), review, decision="rejected", **body)

    assert response.status_code == 200
    assert queued == []
    with factory() as db:
        assert db.get(models.Case, case.id).status == "rejected"


def test_a_rejected_case_that_did_not_come_by_email_has_nobody_to_tell(
    factory, login, queued
) -> None:
    admin, _case, review = review_to_decide(factory, with_mailbox=False)

    response = resolve(login(admin.id), review, decision="rejected", sender_message=MESSAGE)

    assert response.status_code == 200 and queued == []


@pytest.mark.parametrize("body", [{}, {"sender_message": MESSAGE}], ids=["plain", "with message"])
def test_an_approval_queues_the_completion_notice_and_never_the_rejection_one(
    factory, login, queued, body
) -> None:
    admin, case, review = review_to_decide(factory)

    response = resolve(login(admin.id), review, decision="approved", **body)

    assert response.status_code == 200
    assert queued == [(case.id, [], admin.id, None, "complete")]


def test_an_approval_the_reviewer_keeps_quiet_queues_nothing(factory, login, queued) -> None:
    admin, _case, review = review_to_decide(factory)

    response = resolve(
        login(admin.id), review, decision="approved", notify_sender=False, sender_message=MESSAGE
    )

    assert response.status_code == 200 and queued == []


def test_a_message_longer_than_the_limit_is_refused_and_decides_nothing(
    factory, login, queued
) -> None:
    admin, case, review = review_to_decide(factory)

    response = resolve(login(admin.id), review, decision="rejected", sender_message="x" * 2001)

    assert response.status_code == 422 and queued == []
    with factory() as db:
        assert db.get(models.Case, case.id).status == "received"


def test_queue_rejection_notice_needs_a_mailbox_and_words(queued) -> None:
    case = SimpleNamespace(id="case-1", mailbox_id="box-1")

    assert mail.queue_rejection_notice(case, "user-1", f" {MESSAGE} ") is True
    assert mail.queue_rejection_notice(case, "user-1", "   ") is False
    assert mail.queue_rejection_notice(SimpleNamespace(id="c", mailbox_id=None), "u", "x") is False
    assert queued == [("case-1", [], "user-1", MESSAGE, "rejected")]


def test_the_rejected_template_carries_the_reference_and_the_message_only() -> None:
    case = models.Case(
        organization_id="org",
        case_type_id="type",
        external_reference="SUP-2026-000042",
        title="Onboarding Nova",
        sender_email="nova@example.com",
    )

    subject, body = mail.render_response_template(
        mail.DEFAULT_RESPONSE_TEMPLATES["rejected"], case, [], MESSAGE
    )

    assert subject == "[SUP-2026-000042] Votre dossier n’a pas pu être accepté"
    assert "SUP-2026-000042" in body and MESSAGE in body
    assert "Précision" not in body and "{{" not in subject + body


def test_a_rejection_notice_is_sent_once_whatever_the_reminder_limit(
    factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    sent: list[tuple[str, str, str]] = []

    @contextmanager
    def smtp(*_args: object) -> Iterator[SimpleNamespace]:
        yield SimpleNamespace(
            send_message=lambda message: sent.append(
                (message["To"], message["Subject"], message.get_content())
            )
        )

    monkeypatch.setattr(mail, "_smtp_login", smtp)
    monkeypatch.setattr(mail, "cipher", lambda: SimpleNamespace(decrypt=lambda _: b"secret"))
    with factory() as db:
        admin = member(db)
        box = mailbox(db, admin.organization_id)
        case = case_of(db, admin.organization_id, "SUP-7", box.id)
        review = models.HumanReview(
            case_id=case.id, reason="Contrôle", status="resolved", comment=INTERNAL
        )
        db.add(review)
        db.commit()

        def send(kind: str, missing: list[str], comment: str | None = None) -> str:
            result = mail.send_missing_information(
                db, box, case, missing, admin.id, comment, notification_type=kind
            )
            return str(result.get("reason") or result.get("status"))

        # The single reminder allowed per case is spent…
        assert send("incomplete", ["iban"]) == "sent"
        assert send("incomplete", ["kbis"]) == "limit_reached"
        # …the refusal still goes out, once, and does not count as a reminder.
        assert send("rejected", [], MESSAGE) == "sent"
        assert send("rejected", [], MESSAGE) == "duplicate"
        assert send("rejected", [], "Autre formulation") == "duplicate"
        assert case.auto_reply_count == 1
        outbound = db.scalars(
            select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
        ).all()
        assert [message.send_status for message in outbound] == ["sent", "sent"]

    assert len(sent) == 2
    recipient, subject, body = sent[1]
    assert recipient == "lea@fournisseur.example"
    assert subject == "[SUP-7] Votre dossier n’a pas pu être accepté"
    assert "SUP-7" in body and MESSAGE in body
    assert INTERNAL not in body and "Autre formulation" not in body
