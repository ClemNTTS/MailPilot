"""A burst of cases is spread over time so a hosted AI engine stays under its quota."""

import math
from collections.abc import Iterator
from datetime import timedelta
from functools import partial
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import ai_config, models, pacing, workers
from app.api.dependencies import current_user
from app.database import Base, get_db, settings
from app.main import app
from app.pipeline import PIPELINE_STEPS, STAGE_HANDLERS, create_execution

NOW = 1_000.0


class FakeRedis:
    """In-memory stand-in mirroring ``pacing.SCRIPT`` line by line."""

    def __init__(self, as_bytes: bool = False) -> None:
        self.values: dict[str, str] = {}
        self.expiries: dict[str, int] = {}
        self.calls: list[tuple[Any, ...]] = []
        self.as_bytes = as_bytes

    def eval(self, script: str, numkeys: int, key: str, *argv: str) -> str | bytes:
        self.calls.append((script, numkeys, key, *argv))
        assert numkeys == 1
        now, gap, horizon = (float(value) for value in argv)
        free = float(self.values.get(key, "0"))
        start = max(now, free)
        if start - now >= horizon:
            return self.answer("-1")
        self.values[key] = repr(start + gap)
        self.expiries[key] = math.ceil(horizon + gap + 60)
        return self.answer(repr(start - now))

    def answer(self, text: str) -> str | bytes:
        return text.encode() if self.as_bytes else text


class BrokenRedis:
    def __init__(self) -> None:
        self.calls = 0

    def eval(self, *args: Any) -> str:
        self.calls += 1
        raise ConnectionError("redis is down")


@pytest.fixture
def db() -> Iterator[Session]:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)()
    organization = models.Organization(name="Org", slug="pacing")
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


def organization_id(db: Session) -> str:
    return db.scalar(select(models.Organization)).id


def engine_kind(monkeypatch: pytest.MonkeyPatch, kind: str) -> None:
    config = ai_config.AIConfig(kind, kind, model="model")
    monkeypatch.setattr(pacing.ai_config, "for_organization", lambda *_: config)


def limit(db: Session, per_minute: int) -> None:
    db.add(
        models.OrganizationSettings(
            organization_id=organization_id(db), ai_max_cases_per_minute=per_minute
        )
    )
    db.commit()


# --- reserve -----------------------------------------------------------------------------


def test_the_fake_client_mirrors_the_operations_of_the_script() -> None:
    for operation in (
        "tonumber(ARGV[1])",
        "tonumber(ARGV[2])",
        "tonumber(ARGV[3])",
        "redis.call('GET', KEYS[1]) or '0'",
        "math.max(now, free)",
        "if start - now >= horizon then return '-1' end",
        "redis.call('SET', KEYS[1], tostring(start + gap), 'EX', math.ceil(horizon + gap + 60))",
        "return tostring(start - now)",
    ):
        assert operation in pacing.SCRIPT
    assert len(pacing.SCRIPT.strip().splitlines()) == 8


def test_the_first_case_starts_at_once() -> None:
    client = FakeRedis()
    wait = pacing.reserve(client, "org", 5, NOW)
    assert wait == 0.0 and pacing.booked(wait)


def test_reserve_sends_the_script_one_key_per_organization_and_its_numbers() -> None:
    client = FakeRedis()
    pacing.reserve(client, "org-1", 5, NOW)
    assert client.calls == [
        (pacing.SCRIPT, 1, "mailpilot:pace:org-1", repr(NOW), repr(12.0), repr(600.0))
    ]
    assert client.expiries == {"mailpilot:pace:org-1": 672}


@pytest.mark.parametrize(("per_minute", "gap"), [(5, 12.0), (1, 60.0), (60, 1.0), (120, 0.5)])
def test_simultaneous_cases_are_spaced_by_sixty_seconds_over_the_limit(
    per_minute: int, gap: float
) -> None:
    client = FakeRedis()
    waits = [pacing.reserve(client, "org", per_minute, NOW) for _ in range(6)]
    assert waits == pytest.approx([gap * rank for rank in range(6)])
    assert all(pacing.booked(wait) for wait in waits)


def test_a_turn_already_past_is_not_waited_for() -> None:
    client = FakeRedis()
    assert pacing.reserve(client, "org", 5, NOW) == 0.0
    assert pacing.reserve(client, "org", 5, NOW + 5) == pytest.approx(7.0)
    assert pacing.reserve(client, "org", 5, NOW + 24) == 0.0


def test_idle_time_gives_neither_debt_nor_credit() -> None:
    client = FakeRedis()
    for _ in range(3):
        pacing.reserve(client, "org", 5, NOW)
    later = NOW + 3_600
    # The old queue is forgotten, and the quiet hour does not allow a burst either.
    assert pacing.reserve(client, "org", 5, later) == 0.0
    assert pacing.reserve(client, "org", 5, later) == pytest.approx(12.0)
    assert pacing.reserve(client, "org", 5, later) == pytest.approx(24.0)


def test_organizations_do_not_share_turns() -> None:
    client = FakeRedis()
    assert [pacing.reserve(client, "a", 5, NOW) for _ in range(3)] == pytest.approx([0, 12, 24])
    assert pacing.reserve(client, "b", 5, NOW) == 0.0
    assert set(client.values) == {"mailpilot:pace:a", "mailpilot:pace:b"}


def test_beyond_the_horizon_nothing_is_booked() -> None:
    client = FakeRedis()
    # One per minute: ten turns fill the queue up to the horizon.
    for _ in range(10):
        pacing.reserve(client, "org", 1, NOW)
    before = dict(client.values)

    wait = pacing.reserve(client, "org", 1, NOW)
    assert wait == pacing.HORIZON_SECONDS == 600.0
    assert not pacing.booked(wait)
    assert client.values == before

    # Asking again once the queue has moved on books a turn.
    again = pacing.reserve(client, "org", 1, NOW + 100)
    assert again == pytest.approx(500.0) and pacing.booked(again)
    assert client.values != before


def test_booked_tells_a_turn_from_a_request_to_ask_again() -> None:
    assert pacing.booked(0.0) and pacing.booked(599.9)
    assert not pacing.booked(pacing.HORIZON_SECONDS)


def test_reserve_reads_an_answer_given_as_bytes() -> None:
    client = FakeRedis(as_bytes=True)
    assert [pacing.reserve(client, "org", 5, NOW) for _ in range(2)] == pytest.approx([0, 12])
    for _ in range(60):
        pacing.reserve(client, "org", 5, NOW)
    assert pacing.reserve(client, "org", 5, NOW) == pacing.HORIZON_SECONDS


# --- limit_for and wait_for_turn ---------------------------------------------------------


def test_a_hosted_engine_without_settings_uses_the_default_limit(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    assert db.scalar(select(models.OrganizationSettings)) is None
    assert pacing.limit_for(db, organization_id(db)) == pacing.DEFAULT_PER_MINUTE == 5

    client = FakeRedis()
    waits = [
        pacing.wait_for_turn(db, organization_id(db), client=client, clock=lambda: NOW)
        for _ in range(3)
    ]
    assert waits == pytest.approx([0, 12, 24])


def test_a_settings_row_created_without_a_value_gets_the_default(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    db.add(models.OrganizationSettings(organization_id=organization_id(db)))
    db.commit()
    assert pacing.limit_for(db, organization_id(db)) == 5


def test_the_limit_of_the_organization_sets_the_spacing(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    limit(db, 20)
    assert pacing.limit_for(db, organization_id(db)) == 20
    client = FakeRedis()
    waits = [
        pacing.wait_for_turn(db, organization_id(db), client=client, clock=lambda: NOW)
        for _ in range(3)
    ]
    assert waits == pytest.approx([0, 3, 6])
    assert [call[2] for call in client.calls] == [f"mailpilot:pace:{organization_id(db)}"] * 3


def test_a_hosted_engine_set_by_the_environment_is_paced(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "extraction_provider", "auto")
    monkeypatch.setattr(settings, "mistral_api_key", "env-key")
    assert pacing.limit_for(db, organization_id(db)) == 5
    monkeypatch.setattr(settings, "extraction_provider", "deterministic")
    assert pacing.limit_for(db, organization_id(db)) == 0


@pytest.mark.parametrize("per_minute", [0, -1, -30])
def test_a_limit_of_zero_or_less_never_waits_and_never_asks(
    db: Session, monkeypatch: pytest.MonkeyPatch, per_minute: int
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    limit(db, per_minute)
    client = FakeRedis()
    assert pacing.limit_for(db, organization_id(db)) == 0
    for _ in range(3):
        assert pacing.wait_for_turn(db, organization_id(db), client=client) == 0.0
    assert client.calls == []


@pytest.mark.parametrize("kind", ["deterministic", ai_config.OLLAMA_KIND, "none"])
def test_rules_and_local_engines_never_wait_and_never_ask(
    db: Session, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    engine_kind(monkeypatch, kind)
    limit(db, 5)
    client = FakeRedis()
    assert pacing.limit_for(db, organization_id(db)) == 0
    for _ in range(3):
        assert pacing.wait_for_turn(db, organization_id(db), client=client) == 0.0
    assert client.calls == []


def test_a_failing_client_lets_the_case_start_at_once(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    client = BrokenRedis()
    assert pacing.wait_for_turn(db, organization_id(db), client=client, clock=lambda: NOW) == 0.0
    assert client.calls == 1


def test_an_unreadable_answer_lets_the_case_start_at_once(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)

    class Garbled:
        def eval(self, *args: Any) -> str:
            return "not a number"

    assert pacing.wait_for_turn(db, organization_id(db), client=Garbled()) == 0.0


# --- the worker --------------------------------------------------------------------------


class Queue:
    def __init__(self) -> None:
        self.sent: list[tuple[tuple[Any, ...], dict[str, Any] | None, float | None]] = []

    def __call__(
        self,
        args: tuple[Any, ...],
        kwargs: dict[str, Any] | None = None,
        countdown: float | None = None,
    ) -> None:
        self.sent.append((tuple(args), kwargs, countdown))


def worker(db: Session, monkeypatch: pytest.MonkeyPatch) -> tuple[Queue, list[str]]:
    """The worker on the test session, a recording queue and the steps the pipeline ran."""
    queue = Queue()
    calls: list[str] = []

    def handler(name: str):
        def step(db, case, context):
            calls.append(name)
            return {}

        return step

    for name in PIPELINE_STEPS:
        monkeypatch.setitem(STAGE_HANDLERS, name, handler(name))
    monkeypatch.setattr("app.database.SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr(workers.run_pipeline, "apply_async", queue)
    return queue, calls


def waits(monkeypatch: pytest.MonkeyPatch, *answers: float) -> list[str]:
    """``wait_for_turn`` answers these in turn; returns the organizations that asked."""
    left = list(answers)
    asked: list[str] = []

    def wait_for_turn(db: Session, organization_id: str, **_: Any) -> float:
        asked.append(organization_id)
        return left.pop(0)

    monkeypatch.setattr(pacing, "wait_for_turn", wait_for_turn)
    return asked


def test_a_case_that_must_wait_is_queued_again_for_its_turn(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    asked = waits(monkeypatch, 24.0)

    result = workers.run_pipeline(case.id)

    execution = db.scalar(select(models.PipelineExecution))
    assert result == {"status": "paced", "execution_id": execution.id, "wait": 24}
    assert queue.sent == [((case.id, execution.id), {"paced": True}, 24.0)]
    assert asked == [case.organization_id]
    # The pipeline did not start: the execution is still as it was created.
    assert calls == [] and execution.status == "queued"


def test_a_case_whose_turn_has_come_runs_without_asking_again(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    asked = waits(monkeypatch, 24.0)
    first = workers.run_pipeline(case.id)

    result = workers.run_pipeline(case.id, first["execution_id"], paced=True)

    assert result["status"] == "completed" and result["execution_id"] == first["execution_id"]
    assert calls == PIPELINE_STEPS
    assert len(asked) == 1 and len(queue.sent) == 1
    assert db.scalars(select(models.PipelineExecution)).all() == [
        db.get(models.PipelineExecution, first["execution_id"])
    ]


@pytest.mark.parametrize("wait", [0.0, 0.5, 0.99])
def test_a_wait_under_a_second_runs_the_case_now(
    db: Session, monkeypatch: pytest.MonkeyPatch, wait: float
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    waits(monkeypatch, wait)

    assert workers.run_pipeline(case.id)["status"] == "completed"
    assert calls == PIPELINE_STEPS and queue.sent == []


def test_a_wait_of_one_second_is_queued(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    waits(monkeypatch, 1.0)

    result = workers.run_pipeline(case.id)
    assert result["status"] == "paced" and calls == []
    assert queue.sent == [((case.id, result["execution_id"]), {"paced": True}, 1.0)]


def test_beyond_the_horizon_the_case_comes_back_to_ask_again(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    asked = waits(monkeypatch, pacing.HORIZON_SECONDS, 30.0)

    first = workers.run_pipeline(case.id)
    assert first["status"] == "paced" and first["wait"] == 600
    assert queue.sent == [((case.id, first["execution_id"]), {"paced": False}, 600.0)]

    # Delivered as it was queued, it asks for a turn again and this time gets one.
    args, kwargs, _ = queue.sent[0]
    second = workers.run_pipeline(*args, **(kwargs or {}))
    assert second == {"status": "paced", "execution_id": first["execution_id"], "wait": 30}
    assert queue.sent[1] == ((case.id, first["execution_id"]), {"paced": True}, 30.0)
    assert len(asked) == 2 and calls == []


def test_a_burst_runs_one_case_and_spreads_the_others(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    engine_kind(monkeypatch, ai_config.OPENAI_KIND)
    client = FakeRedis()
    monkeypatch.setattr(
        pacing, "wait_for_turn", partial(pacing.wait_for_turn, client=client, clock=lambda: NOW)
    )

    results = [workers.run_pipeline(case.id) for _ in range(3)]

    assert [result["status"] for result in results] == ["completed", "paced", "paced"]
    assert calls == PIPELINE_STEPS
    assert [(kwargs, countdown) for _, kwargs, countdown in queue.sent] == [
        ({"paced": True}, pytest.approx(12.0)),
        ({"paced": True}, pytest.approx(24.0)),
    ]
    assert [args for args, _, _ in queue.sent] == [
        (case.id, result["execution_id"]) for result in results[1:]
    ]


def test_an_engine_without_quota_is_never_paced_by_the_worker(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    engine_kind(monkeypatch, "deterministic")
    client = FakeRedis()
    monkeypatch.setattr(pacing, "wait_for_turn", partial(pacing.wait_for_turn, client=client))

    for _ in range(3):
        assert workers.run_pipeline(case.id)["status"] == "completed"
    assert queue.sent == [] and client.calls == [] and calls == PIPELINE_STEPS * 3


def test_a_case_put_off_and_replaced_is_not_paced(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = db.scalar(select(models.Case))
    queue, calls = worker(db, monkeypatch)
    asked = waits(monkeypatch)
    old = create_execution(db, case)
    old.status = "waiting"
    newer = create_execution(db, case)
    newer.status = "completed"
    # Two executions created in the same clock tick would not be told apart.
    newer.created_at = old.created_at + timedelta(seconds=1)
    db.commit()

    workers.run_pipeline(case.id, old.id)
    # A superseded execution stops before asking for a turn it would waste.
    assert asked == [] and queue.sent == [] and calls == []


# --- the settings API --------------------------------------------------------------------


@pytest.fixture
def api() -> Iterator[TestClient]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False)
    with session_factory() as session:
        organization = models.Organization(name="Org", slug="pacing-api")
        session.add(organization)
        session.flush()
        session.add(
            models.User(
                organization_id=organization.id,
                email="admin@example.com",
                full_name="Admin",
                password_hash="test",
                role="admin",
            )
        )
        session.commit()

    def override_db() -> Iterator[Session]:
        with session_factory() as session:
            yield session

    def override_user() -> models.User:
        with session_factory() as session:
            return session.query(models.User).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        # Writes need the CSRF token both as a cookie and as a header, as a browser sends it.
        yield TestClient(app, cookies={"csrf_token": "token"}, headers={"x-csrf-token": "token"})
    finally:
        app.dependency_overrides.clear()


def test_the_settings_show_the_default_limit(api: TestClient) -> None:
    response = api.get("/api/v1/settings")
    assert response.status_code == 200
    assert response.json()["settings"]["ai_max_cases_per_minute"] == 5


@pytest.mark.parametrize("per_minute", [0, 12, 600])
def test_the_settings_accept_and_return_the_limit(api: TestClient, per_minute: int) -> None:
    response = api.patch("/api/v1/settings", json={"ai_max_cases_per_minute": per_minute})
    assert response.status_code == 200
    assert response.json()["ai_max_cases_per_minute"] == per_minute
    read = api.get("/api/v1/settings").json()["settings"]
    assert read["ai_max_cases_per_minute"] == per_minute


@pytest.mark.parametrize("per_minute", [-1, 601])
def test_the_settings_refuse_a_limit_out_of_range(api: TestClient, per_minute: int) -> None:
    api.patch("/api/v1/settings", json={"ai_max_cases_per_minute": 7})
    response = api.patch("/api/v1/settings", json={"ai_max_cases_per_minute": per_minute})
    assert response.status_code == 422
    assert "ai_max_cases_per_minute" in str(response.json())
    assert api.get("/api/v1/settings").json()["settings"]["ai_max_cases_per_minute"] == 7


def test_every_booked_turn_is_told_apart_from_a_request_to_ask_again() -> None:
    client = FakeRedis()
    waits = [pacing.reserve(client, "org", 5, NOW) for _ in range(60)]
    taken = [wait for wait in waits if pacing.booked(wait)]
    # Fifty turns fit before the horizon; each later call books nothing.
    assert taken == pytest.approx([12.0 * turn for turn in range(50)])
    assert waits[50:] == [pacing.HORIZON_SECONDS] * 10
    assert float(client.values["mailpilot:pace:org"]) == pytest.approx(NOW + 600.0)
