"""A worker killed while it treats a case: the case is finished, one e-mail is sent.

The worker is a real process, killed for real (tests/fakes/dying_worker.py); the task is
then run again as Celery does for a task acknowledged late whose worker was lost.
"""

import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from conftest import ON_POSTGRES, TEST_DATABASE_URL
from cryptography.fernet import Fernet
from sqlalchemy import Engine, create_engine, select
from sqlalchemy.orm import Session

from app import models, workers
from app.database import Base
from app.pipeline import (
    MAX_INTERRUPTIONS,
    PIPELINE_STEPS,
    STAGE_HANDLERS,
    create_execution,
    run,
)

BACKEND = Path(__file__).resolve().parents[1]
KEY = Fernet.generate_key().decode()


@pytest.fixture
def shared(tmp_path: Path, request: pytest.FixtureRequest) -> Iterator[tuple[Engine, str]]:
    """A database two processes can open: the suite's PostgreSQL, or a SQLite file."""
    if ON_POSTGRES:
        yield request.getfixturevalue("database_engine"), TEST_DATABASE_URL
        return
    url = f"sqlite:///{(tmp_path / 'shared.db').as_posix()}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    yield engine, url
    engine.dispose()


def a_case_to_answer(db: Session) -> tuple[models.Case, models.PipelineExecution]:
    db.add(models.Organization(id="org", name="Org", slug="worker-death"))
    db.flush()
    db.add(models.CaseType(id="type", organization_id="org", name="Type"))
    db.flush()
    mailbox = models.Mailbox(
        organization_id="org",
        name="Achats",
        email_address="achats@example.com",
        host="imap.example",
        username="achats",
        encrypted_password=Fernet(KEY.encode()).encrypt(b"secret").decode(),
        auto_reply_enabled=True,
    )
    db.add(mailbox)
    db.flush()
    case = models.Case(
        organization_id="org",
        case_type_id="type",
        mailbox_id=mailbox.id,
        external_reference="DEATH-1",
        title="Dossier complet",
        sender_email="sender@example.com",
        status="ready",
    )
    db.add(case)
    db.flush()
    execution = create_execution(db, case)
    db.commit()
    return case, execution


def worker(url: str, case_id: str, execution_id: str, outbox: Path, death: str):
    return subprocess.run(
        [sys.executable, "tests/fakes/dying_worker.py", case_id, execution_id, str(outbox), death],
        cwd=BACKEND,
        env={
            **os.environ,
            "PYTHONPATH": str(BACKEND),
            "DATABASE_URL": url,
            "FERNET_KEY": KEY,
            "EXTRACTION_PROVIDER": "deterministic",
        },
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize("death", ["in_a_step", "after_the_send"])
def test_a_killed_worker_leaves_a_case_finished_and_one_email(
    shared: tuple[Engine, str], tmp_path: Path, death: str
) -> None:
    engine, url = shared
    outbox = tmp_path / "outbox"
    with Session(engine, expire_on_commit=False) as db:
        case, execution = a_case_to_answer(db)

    killed = worker(url, case.id, execution.id, outbox, death)
    assert killed.returncode == 137, killed.stderr[-2000:]
    with Session(engine) as db:
        # Nothing tidied up behind the dead worker: the execution still says it runs.
        assert db.get(models.PipelineExecution, execution.id).status == "running"

    # Celery gives the task back with the same arguments.
    replayed = worker(url, case.id, execution.id, outbox, "never")
    assert replayed.returncode == 0, replayed.stderr[-2000:]
    assert replayed.stdout.strip().endswith("completed")

    assert len(outbox.read_text(encoding="utf-8").splitlines()) == 1
    with Session(engine) as db:
        assert db.get(models.PipelineExecution, execution.id).status == "completed"
        assert db.get(models.Case, case.id).current_step == "completed"
        steps = db.scalars(
            select(models.PipelineStep).where(models.PipelineStep.execution_id == execution.id)
        ).all()
        assert {step.status for step in steps} <= {"completed", "skipped"}
        # The steps done before the death were not run again.
        again = {step.name for step in steps if step.attempts > 1}
        assert again == ({"validation"} if death == "in_a_step" else {"automatic_response"})
        sent = db.scalars(
            select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
        ).all()
        assert len(sent) == 1
        if death == "in_a_step":
            assert sent[0].send_status == "sent"
        else:
            # The message left, but the worker died before it could say so: it is not
            # sent a second time, and the case says the delivery is not confirmed.
            assert sent[0].send_status == "failed"
            assert "interrompu" in (sent[0].send_error or "")


def test_the_task_is_given_back_when_its_worker_is_lost() -> None:
    assert workers.run_pipeline.acks_late is True
    assert workers.run_pipeline.reject_on_worker_lost is True


def dies(db: object, case: object, context: dict) -> dict:
    # Not an Exception: nothing in the treatment catches it, as nothing catches a kill.
    raise SystemExit(137)


def test_a_step_that_kills_its_worker_each_time_ends_in_failure(
    database_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    with Session(database_engine, expire_on_commit=False) as db:
        case, execution = a_case_to_answer(db)
        step = db.scalar(
            select(models.PipelineStep).where(
                models.PipelineStep.execution_id == execution.id,
                models.PipelineStep.name == PIPELINE_STEPS[0],
            )
        )
        # Left running by a dead worker each time it was taken up again.
        for _ in range(MAX_INTERRUPTIONS - 1):
            step.status = "running"
            execution.status = "running"
            db.commit()
            monkeypatch.setitem(STAGE_HANDLERS, step.name, dies)
            with pytest.raises(SystemExit):
                run(db, case, execution)
            db.rollback()
            assert db.get(models.PipelineStep, step.id).status == "running"
        result = run(db, case, execution)
        assert result.status == "failed"
        assert f"interrompu {MAX_INTERRUPTIONS} fois" in (result.error or "")


def test_waiting_for_a_busy_engine_is_not_counted_as_an_interruption(
    database_engine: Engine,
) -> None:
    with Session(database_engine, expire_on_commit=False) as db:
        case, execution = a_case_to_answer(db)
        step = db.scalar(
            select(models.PipelineStep).where(
                models.PipelineStep.execution_id == execution.id,
                models.PipelineStep.name == PIPELINE_STEPS[0],
            )
        )
        # Put off three times by a busy engine, then its worker dies once.
        step.status, step.attempts = "running", 3
        db.commit()
        assert run(db, case, execution).status != "failed" or "interrompu" not in (
            execution.error or ""
        )
        assert "interrompu" not in (db.get(models.PipelineStep, step.id).error or "")


def test_a_message_being_sent_by_another_worker_is_not_called_interrupted(
    database_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app import mail, security

    monkeypatch.setattr(security.settings, "fernet_key", KEY)
    sent: list[object] = []
    monkeypatch.setattr(mail, "_smtp_login", lambda *_: pytest.fail("sent twice"))
    with Session(database_engine, expire_on_commit=False) as db:
        case, _ = a_case_to_answer(db)
        mailbox = db.get(models.Mailbox, case.mailbox_id)
        key = mail.auto_reply_key(case.id, [], "complete")
        db.add(
            models.EmailMessage(
                case_id=case.id,
                mailbox_id=mailbox.id,
                provider_message_id="<in-flight@example.com>",
                sender=mailbox.email_address,
                recipients=[case.sender_email],
                subject="s",
                body_text="b",
                direction="outbound",
                send_status="queued",
                idempotency_key=key,
            )
        )
        db.commit()
        # Somebody else asks for the same message while it leaves: a duplicate, no more.
        answer = mail.send_missing_information(db, mailbox, case, [], notification_type="complete")
        assert answer["reason"] == "duplicate"
        row = db.scalar(
            select(models.EmailMessage).where(models.EmailMessage.idempotency_key == key)
        )
        assert row.send_status == "queued" and row.send_error is None
        assert sent == []


def test_a_finished_execution_given_back_does_nothing(
    database_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlalchemy.orm import sessionmaker

    from app import database

    monkeypatch.setattr(database, "SessionLocal", sessionmaker(database_engine))
    with Session(database_engine, expire_on_commit=False) as db:
        case, execution = a_case_to_answer(db)
        execution.status = "completed"
        db.commit()
    # The worker died after its last write and before its acknowledgement.
    assert workers.run_pipeline.run(case.id, execution.id) == {
        "status": "completed",
        "execution_id": execution.id,
    }
    with Session(database_engine) as db:
        assert db.scalar(select(models.IntegrationDelivery)) is None
        steps = db.scalars(select(models.PipelineStep)).all()
        assert all(step.attempts == 0 for step in steps)
