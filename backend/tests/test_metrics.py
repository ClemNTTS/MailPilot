"""The dashboard figures are counted by the database: same numbers as counting by hand."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import main, models
from app.api.dependencies import current_user
from app.database import Base, get_db
from app.metrics.router import daily_activity, step_figures

app = main.app


@pytest.fixture
def factory() -> sessionmaker[Session]:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)


def organization(db: Session, slug: str = "acme") -> models.Organization:
    item = models.Organization(name=slug, slug=slug)
    db.add(item)
    db.flush()
    return item


def member(db: Session, organization_id: str, role: str) -> models.User:
    user = models.User(
        organization_id=organization_id,
        email=f"{role}@{organization_id}.example",
        full_name=role,
        password_hash="x",
        role=role,
    )
    db.add(user)
    db.flush()
    return user


def case_type(db: Session, organization_id: str, name: str) -> models.CaseType:
    item = models.CaseType(
        organization_id=organization_id,
        family_id=f"family-{organization_id}-{name}",
        name=name,
        description=name,
    )
    db.add(item)
    db.flush()
    return item


def a_case(
    db: Session,
    kind: models.CaseType,
    reference: str,
    status: str = "complete",
    created_at: datetime | None = None,
) -> models.Case:
    item = models.Case(
        organization_id=kind.organization_id,
        case_type_id=kind.id,
        external_reference=reference,
        title=reference,
        sender_email="sender@supplier.example",
        status=status,
    )
    if created_at:
        item.created_at = created_at
    db.add(item)
    db.flush()
    return item


def a_step(db: Session, case: models.Case, name: str = "classification", **values) -> None:
    execution = models.PipelineExecution(case_id=case.id, status=values.pop("run", "completed"))
    db.add(execution)
    db.flush()
    db.add(
        models.PipelineStep(
            execution_id=execution.id,
            case_id=case.id,
            name=name,
            idempotency_key=f"{execution.id}:{name}",
            status=values.pop("status", "completed"),
            metrics=values.pop("metrics", {}),
            ai_cost=values.pop("ai_cost", 0),
        )
    )
    db.flush()


def priced(db: Session, *steps: tuple[int, float, bool | None]) -> bool:
    """Whether the dashboard would call the summed cost of these steps a real figure."""
    kind = case_type(db, organization(db).id, "T")
    case = a_case(db, kind, "MP-1")
    for tokens, cost, known in steps:
        metrics: dict[str, object] = {"tokens": tokens}
        if known is not None:
            metrics["cost_known"] = known
        a_step(db, case, metrics=metrics, ai_cost=cost)
    return step_figures(db, kind.organization_id)[0]["cost_known"]


def test_daily_activity_fills_gaps_and_ignores_older_cases(factory) -> None:
    with factory() as db:
        kind = case_type(db, organization(db).id, "T")
        for index, (moment, status) in enumerate(
            [
                (datetime(2026, 12, 17, 9, 0), "complete"),
                (datetime(2026, 12, 17, 15, 0), "human_review"),
                (datetime(2026, 12, 15, 8, 0), "approved"),
                (datetime(2026, 11, 1, 8, 0), "complete"),
            ]
        ):
            a_case(db, kind, f"MP-{index}", status, moment)
        other = case_type(db, organization(db, "other").id, "T")
        a_case(db, other, "MP-9", "complete", datetime(2026, 12, 16, 8, 0))
        activity = daily_activity(db, kind.organization_id, datetime(2026, 12, 17).date(), days=3)
    assert activity == [
        {"date": "2026-12-15", "received": 1, "settled": 1},
        {"date": "2026-12-16", "received": 0, "settled": 0},
        {"date": "2026-12-17", "received": 2, "settled": 1},
    ]


def test_cost_is_unknown_when_an_engine_has_no_price(factory) -> None:
    with factory() as db:
        assert not priced(db, (1200, 0.0, False))


def test_cost_is_known_without_any_ai_call(factory) -> None:
    with factory() as db:
        assert priced(db, (0, 0.0, None))


def test_cost_is_known_without_any_step(factory) -> None:
    with factory() as db:
        assert priced(db)


def test_cost_is_known_for_a_priced_engine(factory) -> None:
    with factory() as db:
        assert priced(db, (1200, 0.0004, True))


def test_tokens_without_cost_or_flag_are_not_shown_as_free(factory) -> None:
    with factory() as db:
        assert not priced(db, (1200, 0.0, None))


def test_one_unpriced_step_makes_the_total_unknown(factory) -> None:
    with factory() as db:
        assert not priced(db, (900, 0.0003, True), (300, 0.0, False))


@pytest.fixture
def dashboard(factory, monkeypatch) -> Iterator[dict[str, TestClient]]:
    """Two organisations with work in each; one client per role of the first."""
    monkeypatch.setattr(main, "rate_limit_policy", lambda path, method: None)
    with factory() as db:
        acme = organization(db)
        admin, reviewer = member(db, acme.id, "admin"), member(db, acme.id, "reviewer")
        invoices, quotes = case_type(db, acme.id, "Factures"), case_type(db, acme.id, "Devis")
        now = datetime.now(UTC).replace(tzinfo=None)
        first = a_case(db, invoices, "MP-1", "complete", now)
        second = a_case(db, invoices, "MP-2", "human_review", now - timedelta(days=1))
        third = a_case(db, quotes, "MP-3", "failed", now - timedelta(days=40))
        a_step(
            db,
            first,
            "structured_extraction",
            metrics={"tokens": 1000, "duration_ms": 300, "cost_known": True},
            ai_cost=0.002,
        )
        a_step(db, first, metrics={"duration_ms": 100})
        a_step(
            db,
            second,
            "structured_extraction",
            status="failed",
            run="failed",
            metrics={"tokens": 500, "duration_ms": 200, "cost_known": True},
            ai_cost=0.001,
        )
        a_step(db, third, metrics={"tokens": 200, "cost_known": True}, ai_cost=0.0005)
        for index, (case, size, state) in enumerate(
            [(first, 1000, "done"), (first, 500, "quarantined"), (third, 250, "done")]
        ):
            db.add(
                models.Attachment(
                    case_id=case.id,
                    filename=f"{index}.pdf",
                    mime_type="application/pdf",
                    size=size,
                    sha256=f"{index:064d}",
                    storage_key=f"k{index}",
                    extraction_status=state,
                )
            )
        db.add_all(
            [
                models.HumanReview(case_id=second.id, reason="r", status="open"),
                models.HumanReview(
                    case_id=second.id, reason="r", status="open", assigned_to=reviewer.id
                ),
                models.HumanReview(
                    case_id=first.id, reason="r", status="open", assigned_to=admin.id
                ),
                models.HumanReview(case_id=first.id, reason="r", status="resolved"),
            ]
        )
        # Another organisation's work must never be counted.
        stranger = case_type(db, organization(db, "other").id, "Factures")
        theirs = a_case(db, stranger, "MP-1", "complete", now)
        a_step(db, theirs, metrics={"tokens": 9999, "cost_known": False})
        db.add(models.HumanReview(case_id=theirs.id, reason="r", status="open"))
        db.commit()
        ids = {"admin": admin.id, "reviewer": reviewer.id}

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def sign_in(user_id: str) -> TestClient:
        def user() -> models.User:
            with factory() as db:
                return db.get(models.User, user_id)

        app.dependency_overrides[current_user] = user
        return TestClient(app)

    app.dependency_overrides[get_db] = override_db
    try:
        yield {role: sign_in(user_id) for role, user_id in ids.items()} | {
            "sign_in": sign_in,
            **ids,
        }  # type: ignore[dict-item]
    finally:
        app.dependency_overrides.clear()


def test_the_dashboard_counts_what_the_organisation_holds(dashboard) -> None:
    data = dashboard["sign_in"](dashboard["admin"]).get("/api/v1/metrics").json()
    assert data["total"] == 3
    assert data["by_status"] == {"complete": 1, "human_review": 1, "failed": 1}
    assert data["human_review_rate"] == 33.33
    assert data["pipeline"] == {
        "executions": 4,
        "failed_executions": 1,
        "steps": 4,
        "failed_steps": 1,
        "error_rate": 25.0,
        "average_latency_ms": 200.0,
        "extraction_success_rate": 50.0,
    }
    assert data["ai"] == {
        "tokens": 1700,
        "estimated_cost": 0.0035,
        "cost_known": True,
        "cost_by_type": {"Factures": 0.003, "Devis": 0.0005},
    }
    assert data["files"] == {"count": 3, "bytes": 1750, "quarantined": 1}
    # Three still open; for the administrator: the free one and their own.
    assert data["reviews"] == {"total": 4, "open": 3, "waiting": 2}
    assert len(data["activity"]) == 14
    assert [day["received"] for day in data["activity"][-2:]] == [1, 1]
    assert [day["settled"] for day in data["activity"][-2:]] == [0, 1]


def test_the_dashboard_keeps_the_engine_cost_for_administrators(dashboard) -> None:
    data = dashboard["sign_in"](dashboard["reviewer"]).get("/api/v1/metrics").json()
    assert data["ai"] is None
    assert data["reviews"]["waiting"] == 2


def test_an_empty_organisation_reads_zero_everywhere(factory, monkeypatch) -> None:
    monkeypatch.setattr(main, "rate_limit_policy", lambda path, method: None)
    with factory() as db:
        user = member(db, organization(db).id, "admin")
        db.commit()
        user_id = user.id

    def override_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    def override_user() -> models.User:
        with factory() as db:
            return db.get(models.User, user_id)

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        data = TestClient(app).get("/api/v1/metrics").json()
    finally:
        app.dependency_overrides.clear()
    assert data["total"] == 0 and data["by_status"] == {}
    assert data["pipeline"]["steps"] == 0 and data["pipeline"]["error_rate"] == 0
    assert data["ai"] == {"tokens": 0, "estimated_cost": 0, "cost_known": True, "cost_by_type": {}}
    assert data["files"] == {"count": 0, "bytes": 0, "quarantined": 0}
    assert data["reviews"] == {"total": 0, "open": 0, "waiting": 0}
