"""An off-topic message is requalified by a person, and its settings are checked."""
# ruff: noqa: F811

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app import models, schemas
from app.cases import router as cases_router
from test_work_queue import (  # noqa: F401
    CSRF,
    Login,
    World,
    factory,
    login,
    lone_case,
    world,
)


class Queued:
    id = "task"


@pytest.fixture
def queue(monkeypatch: pytest.MonkeyPatch, factory: sessionmaker[Session]) -> list[tuple]:
    started: list[tuple] = []

    def delay(case_id: str, execution_id: str) -> Queued:
        # The worker reads the database: the person's word must already be written.
        with factory() as db:
            started.append((case_id, db.get(models.Case, case_id).relevance))
        return Queued()

    monkeypatch.setattr(cases_router.run_pipeline, "delay", delay)
    return started


def test_a_decider_requalifies_an_off_topic_message(
    world: World, login: Login, factory: sessionmaker[Session], queue: list
) -> None:
    case_id, _ = lone_case(factory, world, status="off_topic")
    with factory() as db:
        db.get(models.Case, case_id).relevance = "off_topic"
        db.commit()

    # Not a decision an operator takes, nor one taken from another organization.
    refused = login(world.operator.id).post(f"/api/v1/cases/{case_id}/requalify", headers=CSRF)
    assert refused.status_code == 403
    assert queue == []

    done = login(world.reviewer.id).post(f"/api/v1/cases/{case_id}/requalify", headers=CSRF)
    assert done.status_code == 200, done.text
    assert done.json()["steps"] == ["completeness", "decision", "automatic_response"]
    assert queue == [(case_id, "confirmed")]
    with factory() as db:
        case = db.get(models.Case, case_id)
        assert (case.status, case.relevance) == ("processing", "confirmed")
        event = db.scalars(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "case_requalified")
        ).one()
        assert event.case_id == case_id and event.user_id == world.reviewer.id

    # Only an off-topic message is requalified.
    again = login(world.reviewer.id).post(f"/api/v1/cases/{case_id}/requalify", headers=CSRF)
    assert (again.status_code, again.json()["code"]) == (409, "case_not_off_topic")


def rules(**values: object) -> schemas.CaseTypeIn:
    return schemas.CaseTypeIn(name="Type", description="", decision_rules=values)


def test_the_settings_of_a_case_type_are_checked() -> None:
    kept = rules(off_topic_threshold=25, off_topic_reply=False).decision_rules
    assert kept == {"off_topic_threshold": 25, "off_topic_reply": False}
    for wrong in (
        {"off_topic_threshold": 140},
        {"off_topic_threshold": "x"},
        {"off_topic_reply": 1},
    ):
        with pytest.raises(ValidationError):
            rules(**wrong)
    with_text = schemas.CaseTypeIn(
        name="Type",
        description="",
        response_templates={"off_topic": {"subject": "Non traité", "body": "{{missing_fields}}"}},
    )
    assert "off_topic" in with_text.response_templates
