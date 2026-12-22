"""A busy AI engine puts a case off; it does not fail it."""

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app import models, workers
from app.database import Base
from app.exceptions.service import refresh_organization
from app.llm import passing_failure
from app.pipeline import (
    PIPELINE_STEPS,
    RETRY_DELAYS,
    STAGE_HANDLERS,
    create_execution,
    run,
    waiting_delay,
)

AI_STEP = "structured_extraction"


def refused(status: int) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://ai.example/chat/completions")
    return httpx.HTTPStatusError(
        f"{status}", request=request, response=httpx.Response(status, request=request)
    )


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)()
    organization = models.Organization(name="Org", slug="retry")
    session.add(organization)
    session.flush()
    session.add(models.CaseType(id="type", organization_id=organization.id, name="Type"))
    session.flush()
    session.add(
        models.Case(
            organization_id=organization.id,
            case_type_id="type",
            external_reference="TEST-001",
            title="Test",
            sender_email="sender@example.com",
        )
    )
    session.commit()
    yield session
    session.close()


def stages(monkeypatch, failures: list[BaseException]) -> list[str]:
    """Every step succeeds, except the AI one while ``failures`` is not empty."""
    calls: list[str] = []

    def handler(name: str):
        def step(db, case, context):
            calls.append(name)
            if name == AI_STEP and failures:
                raise failures.pop(0)
            return {}

        return step

    for name in PIPELINE_STEPS:
        monkeypatch.setitem(STAGE_HANDLERS, name, handler(name))
    return calls


def the_step(db, execution) -> models.PipelineStep:
    return db.scalar(
        select(models.PipelineStep).where(
            models.PipelineStep.execution_id == execution.id,
            models.PipelineStep.name == AI_STEP,
        )
    )


def test_only_passing_failures_are_worth_another_try() -> None:
    assert all(passing_failure(refused(code)) for code in (429, 500, 502, 503, 504, 529))
    assert passing_failure(httpx.ConnectError("no route"))
    assert passing_failure(httpx.ReadTimeout("slow"))
    # A wrong key or a refused request will not fix itself.
    assert not any(passing_failure(refused(code)) for code in (400, 401, 403, 404))
    assert not passing_failure(ValueError("Réponse invalide"))
    try:
        try:
            raise refused(429)
        except httpx.HTTPStatusError as error:
            raise RuntimeError("Extraction impossible") from error
    except RuntimeError as wrapped:
        assert passing_failure(wrapped)


def test_a_busy_engine_puts_the_case_off_then_resumes_where_it_stopped(db, monkeypatch) -> None:
    case = db.scalar(select(models.Case))
    calls = stages(monkeypatch, [refused(429)])
    execution = create_execution(db, case)

    result = run(db, case, execution)
    step = the_step(db, execution)
    assert (result.status, step.status) == ("waiting", "waiting")
    assert "nouvel essai automatique dans 1 min" in step.error
    assert waiting_delay(db, result) == RETRY_DELAYS[0]
    # Nothing after the busy step ran, and nobody is alerted: it is not a failure.
    assert calls[-1] == AI_STEP and "decision" not in calls
    refresh_organization(db, case.organization_id)
    assert db.scalars(select(models.OperationalException)).all() == []

    before = list(calls)
    result = run(db, case, execution)
    assert result.status == "completed"
    # The steps already done are not done again.
    assert calls[len(before) :] == PIPELINE_STEPS[PIPELINE_STEPS.index(AI_STEP) :]
    assert the_step(db, execution).attempts == 2 and the_step(db, execution).error is None


def test_the_wait_grows_and_ends_in_a_failure(db, monkeypatch) -> None:
    case = db.scalar(select(models.Case))
    stages(monkeypatch, [refused(503)] * 10)
    execution = create_execution(db, case)
    waits = []
    for _ in RETRY_DELAYS:
        assert run(db, case, execution).status == "waiting"
        waits.append(waiting_delay(db, execution))
    assert tuple(waits) == RETRY_DELAYS == (60, 300, 900)

    result = run(db, case, execution)
    assert result.status == "failed" and the_step(db, execution).status == "failed"
    assert the_step(db, execution).attempts == len(RETRY_DELAYS) + 1


def test_a_real_error_fails_at_once(db, monkeypatch) -> None:
    case = db.scalar(select(models.Case))
    stages(monkeypatch, [refused(401)])
    execution = create_execution(db, case)
    assert run(db, case, execution).status == "failed"
    assert the_step(db, execution).attempts == 1


class Queue:
    def __init__(self) -> None:
        self.sent: list[tuple[tuple, int]] = []

    def __call__(self, args, countdown):
        self.sent.append((tuple(args), countdown))


def worker(db, monkeypatch) -> Queue:
    queue = Queue()
    monkeypatch.setattr("app.database.SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr(workers.run_pipeline, "apply_async", queue)
    return queue


def test_the_worker_schedules_its_own_return(db, monkeypatch) -> None:
    case = db.scalar(select(models.Case))
    stages(monkeypatch, [refused(429)])
    queue = worker(db, monkeypatch)

    first = workers.run_pipeline(case.id)
    assert first["status"] == "waiting"
    assert queue.sent == [((case.id, first["execution_id"]), 60)]

    second = workers.run_pipeline(case.id, first["execution_id"])
    assert second["status"] == "completed" and len(queue.sent) == 1


def test_a_newer_processing_replaces_the_one_put_off(db, monkeypatch) -> None:
    case = db.scalar(select(models.Case))
    calls = stages(monkeypatch, [refused(429)])
    queue = worker(db, monkeypatch)
    first = workers.run_pipeline(case.id)
    # A reply arrives meanwhile and the case is processed again, successfully.
    assert workers.run_pipeline(case.id)["status"] == "completed"

    done = len(calls)
    result = workers.run_pipeline(case.id, first["execution_id"])
    assert result["status"] == "skipped" and len(calls) == done
    assert len(queue.sent) == 1
    old = db.get(models.PipelineExecution, first["execution_id"])
    assert "plus récent" in old.error
