"""« À traiter » : who sees which decision and which problem, and what each may do."""

from collections.abc import Callable, Iterator
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session, sessionmaker

from app import main, models
from app.api.dependencies import current_user
from app.database import get_db, utcnow

app = main.app
# Run a second time on PostgreSQL in CI: see tests/conftest.py.
pytestmark = pytest.mark.postgres

CSRF = {"x-csrf-token": "token"}
Login = Callable[[str], TestClient]


@pytest.fixture
def factory(database_engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(database_engine, expire_on_commit=False)


@pytest.fixture
def login(factory: sessionmaker[Session], monkeypatch: pytest.MonkeyPatch) -> Iterator[Login]:
    # No Redis in tests: without this every write waits for the connection to time out.
    monkeypatch.setattr(main, "rate_limit_policy", lambda path, method: None)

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


def member(
    db: Session,
    role: str,
    slug: str = "acme",
    *,
    name: str | None = None,
    active: bool = True,
    service: bool = False,
) -> models.User:
    organization = db.scalar(select(models.Organization).where(models.Organization.slug == slug))
    if organization is None:
        organization = models.Organization(name=slug, slug=slug)
        db.add(organization)
        db.flush()
    name = name or role
    user = models.User(
        organization_id=organization.id,
        email=f"{name.replace(' ', '.')}@{slug}.example",
        full_name=name,
        password_hash="x",
        role=role,
        is_active=active,
        is_service=service,
    )
    db.add(user)
    db.commit()
    return user


def make_case(db: Session, organization_id: str, reference: str = "MP-1") -> models.Case:
    case_type = models.CaseType(
        organization_id=organization_id, family_id=f"family-{reference}", name="T", description="T"
    )
    db.add(case_type)
    db.flush()
    case = models.Case(
        organization_id=organization_id,
        case_type_id=case_type.id,
        external_reference=reference,
        title="Dossier test",
        sender_email="sender@example.com",
        status="human_review",
        received_at=utcnow(),
    )
    db.add(case)
    db.commit()
    return case


def make_review(
    db: Session,
    case: models.Case,
    *,
    assigned_to: str | None = None,
    locked_by: str | None = None,
    status: str = "open",
) -> models.HumanReview:
    review = models.HumanReview(
        case_id=case.id,
        reason="Décision requise",
        assigned_to=assigned_to,
        locked_by=locked_by,
        status=status,
    )
    db.add(review)
    db.commit()
    return review


def make_incident(
    db: Session,
    organization_id: str,
    key: str,
    *,
    case: models.Case | None = None,
    status: str = "open",
    kind: str = "pipeline_error",
    evidence: dict | None = None,
) -> models.OperationalException:
    item = models.OperationalException(
        organization_id=organization_id,
        case_id=case.id if case else None,
        exception_type=kind,
        source_key=key,
        cause="Cause",
        evidence=evidence or {},
        recommended_actions=[],
        status=status,
    )
    db.add(item)
    db.commit()
    return item


class World:
    """One organization with every role, its reviews and its incidents; and a neighbour."""

    def __init__(self, db: Session) -> None:
        self.admin = member(db, "admin", name="Alice Admin")
        self.reviewer = member(db, "reviewer", name="Rémi Reviewer")
        self.colleague = member(db, "reviewer", name="Chloé Collègue")
        self.operator = member(db, "operator", name="Omar Opérateur")
        self.viewer = member(db, "viewer", name="Vera Viewer")
        self.org = self.admin.organization_id
        self.case = make_case(db, self.org)
        self.mine = make_review(db, self.case, assigned_to=self.reviewer.id)
        self.unassigned = make_review(db, self.case)
        self.theirs = make_review(db, self.case, assigned_to=self.colleague.id)
        self.done = make_review(db, self.case, assigned_to=self.reviewer.id, status="resolved")
        self.case_incident = make_incident(db, self.org, "pipeline-step:1", case=self.case)
        self.technical = make_incident(db, self.org, "mailbox-sync:1", kind="sync_error")
        self.closed = make_incident(
            db, self.org, "pipeline-step:2", case=self.case, status="resolved"
        )
        self.stranger = member(db, "admin", "other", name="Zoé Voisine")
        self.other_org = self.stranger.organization_id
        other_case = make_case(db, self.other_org, "MP-OTHER")
        self.other_review = make_review(db, other_case)
        self.other_incident = make_incident(db, self.other_org, "pipeline-step:9", case=other_case)

    def user(self, role: str) -> models.User:
        return {"admin": self.admin, "reviewer": self.reviewer, "operator": self.operator}[role]


@pytest.fixture
def world(factory: sessionmaker[Session]) -> World:
    with factory() as db:
        return World(db)


def ids(response) -> set[str]:
    assert response.status_code == 200, response.text
    return {item["id"] for item in response.json()["items"]}


# --- (a) what a reviewer sees ------------------------------------------------------------


def test_a_reviewer_sees_their_reviews_and_the_unassigned_ones(world: World, login: Login) -> None:
    client = login(world.reviewer.id)
    assert ids(client.get("/api/v1/reviews")) == {
        world.mine.id,
        world.unassigned.id,
        world.done.id,
    }
    assert ids(client.get("/api/v1/reviews?assigned_to=unassigned")) == {world.unassigned.id}


@pytest.mark.parametrize("role", ["admin", "operator"])
def test_admin_and_operator_see_every_review_of_their_organization(
    world: World, login: Login, role: str
) -> None:
    assert ids(login(world.user(role).id).get("/api/v1/reviews")) == {
        world.mine.id,
        world.unassigned.id,
        world.theirs.id,
        world.done.id,
    }


def test_review_detail_follows_the_same_visibility(world: World, login: Login) -> None:
    client = login(world.reviewer.id)
    assert client.get(f"/api/v1/reviews/{world.mine.id}").status_code == 200
    unassigned = client.get(f"/api/v1/reviews/{world.unassigned.id}")
    assert unassigned.status_code == 200
    assert unassigned.json()["can_claim"] is True
    assert client.get(f"/api/v1/reviews/{world.theirs.id}").status_code == 403
    assert client.get(f"/api/v1/reviews/{world.other_review.id}").status_code == 403


def test_review_detail_tells_what_happened_to_this_review_and_to_no_other(
    world: World, login: Login
) -> None:
    """The history was read under a name no event is written with, so it was always empty.
    It is the history of one review: the same case carries a colleague's review, which this
    reviewer may not open."""
    given = login(world.admin.id).post(
        f"/api/v1/reviews/{world.theirs.id}/assign",
        json={"assigned_to": world.colleague.id},
        headers=CSRF,
    )
    assert given.status_code == 200, given.text
    client = login(world.reviewer.id)
    for step in ("claim", "release"):
        done = client.post(f"/api/v1/reviews/{world.unassigned.id}/{step}", headers=CSRF)
        assert done.status_code == 200, done.text

    history = client.get(f"/api/v1/reviews/{world.unassigned.id}").json()["history"]

    assert [event["event_type"] for event in history] == ["review_claimed", "review_released"]
    assert {event["entity_id"] for event in history} == {world.unassigned.id}
    assert {event["user_id"] for event in history} == {world.reviewer.id}
    assert client.get(f"/api/v1/reviews/{world.mine.id}").json()["history"] == []


def test_a_reviewer_claims_an_unassigned_review_but_not_a_colleagues(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.reviewer.id)
    taken = client.post(f"/api/v1/reviews/{world.unassigned.id}/claim", headers=CSRF)
    assert taken.status_code == 200, taken.text
    assert taken.json()["locked_by"] == world.reviewer.id
    with factory() as db:
        assert db.get(models.HumanReview, world.unassigned.id).assigned_to == world.reviewer.id
    refused = client.post(f"/api/v1/reviews/{world.theirs.id}/claim", headers=CSRF)
    assert refused.status_code == 409
    assert refused.json()["code"] == "review_assigned_to_another"


# --- (b) an operator assigns, never decides ----------------------------------------------


def test_an_operator_can_neither_claim_nor_decide(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    assert (
        client.post(f"/api/v1/reviews/{world.unassigned.id}/claim", headers=CSRF).status_code == 403
    )
    decision = {"decision": "approved", "comment": "Tout est en ordre"}
    assert (
        client.post(
            f"/api/v1/reviews/{world.unassigned.id}/resolve", json=decision, headers=CSRF
        ).status_code
        == 403
    )
    with factory() as db:
        review = db.get(models.HumanReview, world.unassigned.id)
        assert review.locked_by is None
        assert review.status == "open"


def test_an_operator_still_assigns_and_the_reviewer_is_not_blocked(
    world: World, login: Login
) -> None:
    assigned = login(world.operator.id).post(
        f"/api/v1/reviews/{world.unassigned.id}/assign",
        json={"assigned_to": world.reviewer.id},
        headers=CSRF,
    )
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["assigned_to"] == world.reviewer.id
    claim = login(world.reviewer.id).post(
        f"/api/v1/reviews/{world.unassigned.id}/claim", headers=CSRF
    )
    assert claim.status_code == 200


# --- 3. can_decide / can_claim -----------------------------------------------------------


def flags(client: TestClient) -> dict[str, tuple[bool, bool]]:
    response = client.get("/api/v1/reviews")
    assert response.status_code == 200, response.text
    return {
        item["id"]: (item["can_claim"], item["can_decide"]) for item in response.json()["items"]
    }


def test_review_items_tell_what_the_reviewer_may_do(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.reviewer.id)
    assert flags(client) == {
        world.mine.id: (True, False),
        world.unassigned.id: (True, False),
        world.done.id: (False, False),
    }
    client.post(f"/api/v1/reviews/{world.mine.id}/claim", headers=CSRF)
    with factory() as db:
        db.get(models.HumanReview, world.unassigned.id).locked_by = world.admin.id
        db.commit()
    after = flags(login(world.reviewer.id))
    assert after[world.mine.id] == (False, True)
    assert after[world.unassigned.id] == (False, False)


def test_review_items_never_offer_a_decision_to_an_operator(world: World, login: Login) -> None:
    assert set(flags(login(world.operator.id)).values()) == {(False, False)}


def test_review_items_for_an_admin(world: World, login: Login) -> None:
    client = login(world.admin.id)
    assert flags(client) == {
        world.mine.id: (True, False),
        world.unassigned.id: (True, False),
        world.theirs.id: (True, False),
        world.done.id: (False, False),
    }
    client.post(f"/api/v1/reviews/{world.theirs.id}/claim", headers=CSRF)
    assert flags(login(world.admin.id))[world.theirs.id] == (False, True)


@pytest.mark.parametrize("role", ["admin", "reviewer"])
def test_the_flags_match_what_the_server_accepts(world: World, login: Login, role: str) -> None:
    user = world.user(role)
    decision = {"decision": "approved", "comment": "Tout est en ordre", "notify_sender": False}
    for review_id, (may_claim, may_decide) in flags(login(user.id)).items():
        client = login(user.id)
        if not may_decide:
            refused = client.post(
                f"/api/v1/reviews/{review_id}/resolve", json=decision, headers=CSRF
            )
            assert refused.status_code in {403, 409}, review_id
        claim = client.post(f"/api/v1/reviews/{review_id}/claim", headers=CSRF)
        assert (claim.status_code == 200) is may_claim, review_id


# --- (c) technical incidents belong to administrators ------------------------------------


@pytest.mark.parametrize("role", ["reviewer", "operator"])
def test_incidents_without_a_case_are_hidden_from_non_admins(
    world: World, login: Login, role: str
) -> None:
    client = login(world.user(role).id)
    assert ids(client.get("/api/v1/exceptions")) == {world.case_incident.id}
    assert ids(client.get("/api/v1/exceptions?status=")) == {
        world.case_incident.id,
        world.closed.id,
    }
    hidden = f"/api/v1/exceptions/{world.technical.id}"
    calls = [
        client.get(hidden),
        client.post(f"{hidden}/lock", headers=CSRF),
        client.post(f"{hidden}/unlock", headers=CSRF),
        client.patch(f"{hidden}/assign", json={"user_id": None}, headers=CSRF),
        client.patch(f"{hidden}/priority", json={"priority": "low"}, headers=CSRF),
        client.post(f"{hidden}/comments", json={"comment": "Vu"}, headers=CSRF),
        client.post(f"{hidden}/resolve", json={"resolution": "Réglé"}, headers=CSRF),
        client.post(
            "/api/v1/exceptions/bulk",
            json={
                "ids": [world.case_incident.id, world.technical.id],
                "action": "priority",
                "priority": "low",
            },
            headers=CSRF,
        ),
    ]
    assert [call.status_code for call in calls] == [404] * len(calls)
    assert {call.json()["code"] for call in calls} == {"not_found"}


def test_a_hidden_incident_is_left_untouched(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    login(world.operator.id).post(
        "/api/v1/exceptions/bulk",
        json={
            "ids": [world.case_incident.id, world.technical.id],
            "action": "priority",
            "priority": "urgent",
        },
        headers=CSRF,
    )
    with factory() as db:
        assert db.get(models.OperationalException, world.technical.id).priority == "normal"
        assert db.get(models.OperationalException, world.case_incident.id).priority == "normal"


def test_an_admin_sees_and_handles_incidents_without_a_case(world: World, login: Login) -> None:
    client = login(world.admin.id)
    assert ids(client.get("/api/v1/exceptions")) == {world.case_incident.id, world.technical.id}
    assert client.get(f"/api/v1/exceptions/{world.technical.id}").status_code == 200
    resolved = client.post(
        f"/api/v1/exceptions/{world.technical.id}/resolve",
        json={"resolution": "Mot de passe renouvelé"},
        headers=CSRF,
    )
    assert resolved.status_code == 200, resolved.text


# --- 1. the counters of the screen -------------------------------------------------------


@pytest.mark.parametrize(
    ("role", "decisions", "problems"),
    [("admin", 3, 2), ("operator", 3, 1), ("reviewer", 2, 1)],
)
def test_the_summary_counts_what_the_lists_show(
    world: World, login: Login, role: str, decisions: int, problems: int
) -> None:
    client = login(world.user(role).id)
    summary = client.get("/api/v1/work/summary")
    assert summary.status_code == 200, summary.text
    assert summary.json() == {"decisions": {"open": decisions}, "problems": {"open": problems}}
    listed = [
        item
        for item in client.get("/api/v1/reviews").json()["items"]
        if item["status"] != "resolved"
    ]
    assert len(listed) == decisions
    assert client.get("/api/v1/exceptions").json()["total"] == problems


def test_the_summary_counts_reviews_in_progress(world: World, login: Login) -> None:
    login(world.reviewer.id).post(f"/api/v1/reviews/{world.mine.id}/claim", headers=CSRF)
    summary = login(world.reviewer.id).get("/api/v1/work/summary").json()
    assert summary["decisions"] == {"open": 2}


def test_the_summary_is_scoped_to_the_organization(world: World, login: Login) -> None:
    assert login(world.stranger.id).get("/api/v1/work/summary").json() == {
        "decisions": {"open": 1},
        "problems": {"open": 1},
    }


def test_the_summary_is_refused_to_a_viewer(world: World, login: Login) -> None:
    assert login(world.viewer.id).get("/api/v1/work/summary").status_code == 403


# --- 2. who work can be given to ---------------------------------------------------------


@pytest.mark.parametrize("role", ["admin", "reviewer", "operator"])
def test_assignable_users_are_the_active_staff_of_the_organization(
    world: World, login: Login, factory: sessionmaker[Session], role: str
) -> None:
    with factory() as db:
        member(db, "reviewer", name="Bob Parti", active=False)
        member(db, "admin", name="Clé API", service=True)
    response = login(world.user(role).id).get("/api/v1/users/assignable")
    assert response.status_code == 200, response.text
    assert response.json() == {
        "items": [
            {
                "id": world.admin.id,
                "full_name": "Alice Admin",
                "role": "admin",
                "role_name": "Administrateur",
            },
            {
                "id": world.colleague.id,
                "full_name": "Chloé Collègue",
                "role": "reviewer",
                "role_name": "Relecteur",
            },
            {
                "id": world.operator.id,
                "full_name": "Omar Opérateur",
                "role": "operator",
                "role_name": "Opérateur",
            },
            {
                "id": world.reviewer.id,
                "full_name": "Rémi Reviewer",
                "role": "reviewer",
                "role_name": "Relecteur",
            },
        ]
    }


def test_assignable_users_of_another_organization_are_not_listed(
    world: World, login: Login
) -> None:
    response = login(world.stranger.id).get("/api/v1/users/assignable")
    assert response.json() == {
        "items": [
            {
                "id": world.stranger.id,
                "full_name": "Zoé Voisine",
                "role": "admin",
                "role_name": "Administrateur",
            }
        ]
    }


def test_assignable_users_are_refused_to_a_viewer(world: World, login: Login) -> None:
    assert login(world.viewer.id).get("/api/v1/users/assignable").status_code == 403


def test_the_user_directory_stays_with_administrators(world: World, login: Login) -> None:
    assert login(world.operator.id).get("/api/v1/users").status_code == 403
    assert login(world.admin.id).get("/api/v1/users").status_code == 200


# --- 4. bulk actions ---------------------------------------------------------------------


def bulk(client: TestClient, world: World, **body):
    return client.post(
        "/api/v1/exceptions/bulk", json={"ids": [world.case_incident.id], **body}, headers=CSRF
    )


def test_bulk_assignment_requires_an_explicit_assignee(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        db.get(models.OperationalException, world.case_incident.id).assigned_to = world.admin.id
        db.commit()
    response = bulk(login(world.operator.id), world, action="assign")
    assert response.status_code == 422
    assert response.json()["code"] == "assignee_required"
    with factory() as db:
        item = db.get(models.OperationalException, world.case_incident.id)
        assert item.assigned_to == world.admin.id


def test_bulk_assignment_refuses_a_user_of_another_organization(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    assert bulk(client, world, action="assign", assigned_to=world.stranger.id).status_code == 404
    assert bulk(client, world, action="assign", assigned_to="unknown").status_code == 404
    assert bulk(client, world, action="assign", assigned_to=world.viewer.id).status_code == 422
    with factory() as db:
        assert db.get(models.OperationalException, world.case_incident.id).assigned_to is None


def test_bulk_assignment_assigns_and_audits(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    response = bulk(login(world.operator.id), world, action="assign", assigned_to=world.reviewer.id)
    assert response.status_code == 200, response.text
    assert response.json() == {"updated": 1}
    with factory() as db:
        item = db.get(models.OperationalException, world.case_incident.id)
        assert item.assigned_to == world.reviewer.id
        event = db.scalar(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "exception_bulk_assign")
        )
        assert event.previous_value == {"assigned_to": None}
        assert event.new_value == {"assigned_to": world.reviewer.id}


def test_bulk_assignment_still_reads_the_former_field_name(world: World, login: Login) -> None:
    response = bulk(login(world.admin.id), world, action="assign", user_id=world.reviewer.id)
    assert response.status_code == 200, response.text


def test_bulk_priority_and_resolution_still_work(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    assert bulk(client, world, action="priority", priority="urgent").status_code == 200
    assert bulk(client, world, action="priority").status_code == 400
    assert bulk(client, world, action="resolve").status_code == 400
    assert bulk(client, world, action="resolve", resolution="Corrigé à la main").status_code == 200
    with factory() as db:
        item = db.get(models.OperationalException, world.case_incident.id)
        assert item.priority == "urgent"
        assert item.status == "resolved"
        assert item.resolved_by == world.operator.id
        event = db.scalar(
            select(models.AuditEvent).where(
                models.AuditEvent.event_type == "exception_bulk_priority"
            )
        )
        assert event.previous_value == {"priority": "normal"}
        assert event.new_value == {"priority": "urgent"}


def test_bulk_refuses_an_incident_of_another_organization(world: World, login: Login) -> None:
    response = login(world.admin.id).post(
        "/api/v1/exceptions/bulk",
        json={"ids": [world.other_incident.id], "action": "priority", "priority": "low"},
        headers=CSRF,
    )
    assert response.status_code == 403


# --- 5. evidence a person can read -------------------------------------------------------


def test_an_incident_carries_readable_evidence_lines(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    evidence = {"step_id": "abc", "attempts": 3, "error": "Délai dépassé"}
    with factory() as db:
        db.get(models.OperationalException, world.case_incident.id).evidence = evidence
        db.commit()
    client = login(world.operator.id)
    expected = [
        {"label": "Tentatives", "value": "3"},
        {"label": "Erreur", "value": "Délai dépassé"},
    ]
    detail = client.get(f"/api/v1/exceptions/{world.case_incident.id}").json()
    assert detail["evidence"] == evidence
    assert detail["evidence_lines"] == expected
    (listed,) = client.get("/api/v1/exceptions").json()["items"]
    assert listed["evidence_lines"] == expected


# --- 7. what is written to the audit trail -----------------------------------------------


def events(factory: sessionmaker[Session], event_type: str) -> list[models.AuditEvent]:
    with factory() as db:
        return list(
            db.scalars(select(models.AuditEvent).where(models.AuditEvent.event_type == event_type))
        )


def test_changing_the_priority_of_an_incident_is_audited(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    url = f"/api/v1/exceptions/{world.case_incident.id}/priority"
    client = login(world.operator.id)
    assert client.patch(url, json={"priority": "urgent"}, headers=CSRF).status_code == 200
    assert client.patch(url, json={"priority": "urgent"}, headers=CSRF).status_code == 200
    (event,) = events(factory, "exception_priority_changed")
    assert event.previous_value == {"priority": "normal"}
    assert event.new_value == {"priority": "urgent"}
    assert event.user_id == world.operator.id
    assert event.entity_id == world.case_incident.id
    assert event.case_id == world.case.id
    assert event.organization_id == world.org


def test_releasing_the_lock_of_an_incident_is_audited(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    base = f"/api/v1/exceptions/{world.case_incident.id}"
    assert client.post(f"{base}/lock", headers=CSRF).status_code == 200
    assert client.post(f"{base}/unlock", headers=CSRF).status_code == 200
    assert client.post(f"{base}/unlock", headers=CSRF).status_code == 200
    (event,) = events(factory, "exception_unlocked")
    assert event.previous_value == {"locked_by": world.operator.id}
    assert event.new_value == {"locked_by": None}
    assert event.user_id == world.operator.id
    (locked,) = events(factory, "exception_locked")
    assert locked.previous_value == {"locked_by": None}
    assert locked.new_value == {"locked_by": world.operator.id}


def test_releasing_a_review_is_audited_and_frees_it(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.reviewer.id)
    client.post(f"/api/v1/reviews/{world.mine.id}/claim", headers=CSRF)
    other = login(world.colleague.id).post(f"/api/v1/reviews/{world.mine.id}/release", headers=CSRF)
    assert other.status_code == 403
    released = login(world.reviewer.id).post(
        f"/api/v1/reviews/{world.mine.id}/release", headers=CSRF
    )
    assert released.status_code == 200, released.text
    assert released.json() == {"id": world.mine.id, "status": "open", "locked_by": None}
    (event,) = events(factory, "review_released")
    assert event.previous_value == {"locked_by": world.reviewer.id, "status": "in_progress"}
    assert event.new_value == {"locked_by": None, "status": "open"}
    assert event.user_id == world.reviewer.id
    assert event.case_id == world.case.id
    assert (
        login(world.operator.id)
        .post(f"/api/v1/reviews/{world.mine.id}/release", headers=CSRF)
        .status_code
        == 403
    )


def test_changing_the_priority_of_a_review_is_audited(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    url = f"/api/v1/reviews/{world.mine.id}/priority"
    changed = login(world.operator.id).patch(url, json={"priority": "high"}, headers=CSRF)
    assert changed.status_code == 200, changed.text
    assert changed.json()["priority"] == "high"
    (event,) = events(factory, "review_priority_changed")
    assert event.previous_value == {"priority": "normal"}
    assert event.new_value == {"priority": "high"}
    assert event.user_id == world.operator.id
    refused = login(world.reviewer.id).patch(url, json={"priority": "low"}, headers=CSRF)
    assert refused.status_code == 403
    assert (
        login(world.stranger.id).patch(url, json={"priority": "low"}, headers=CSRF).status_code
        == 403
    )


def test_assigning_a_review_records_the_lock_it_releases(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    login(world.reviewer.id).post(f"/api/v1/reviews/{world.mine.id}/claim", headers=CSRF)
    login(world.operator.id).post(
        f"/api/v1/reviews/{world.mine.id}/assign",
        json={"assigned_to": world.colleague.id},
        headers=CSRF,
    )
    (event,) = events(factory, "review_assigned")
    assert event.previous_value == {
        "assigned_to": world.reviewer.id,
        "locked_by": world.reviewer.id,
    }
    assert event.new_value["assigned_to"] == world.colleague.id
    assert event.new_value["locked_by"] is None
    with factory() as db:
        assert db.get(models.HumanReview, world.mine.id).status == "open"


# --- 8. a field key is unique on a case type ---------------------------------------------


def test_a_duplicate_field_key_is_refused(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        case_type = models.CaseType(
            organization_id=world.org, family_id="family-draft", name="Brouillon", description="T"
        )
        db.add(case_type)
        db.flush()
        db.add(
            models.FieldDefinition(
                case_type_id=case_type.id,
                key=" IBAN ",
                label="IBAN",
                description="Ancienne clé",
                field_type="iban",
            )
        )
        db.commit()
        assert case_type.status == "draft"
        url = f"/api/v1/case-types/{case_type.id}/fields"
    client = login(world.admin.id)
    body = {"key": "siret", "label": "SIRET", "description": "Numéro SIRET"}
    assert client.post(url, json=body, headers=CSRF).status_code == 200
    again = client.post(url, json={**body, "label": "SIRET bis"}, headers=CSRF)
    assert again.status_code == 409
    assert again.json()["code"] == "field_key_already_exists"
    assert "siret" in again.json()["message"]
    legacy = client.post(url, json={**body, "key": "iban"}, headers=CSRF)
    assert legacy.status_code == 409
    with factory() as db:
        keys = db.scalars(select(models.FieldDefinition.key)).all()
        assert sorted(keys) == [" IBAN ", "siret"]


# --- (b) deciding from the case follows the same rules -----------------------------------

DECISION = {"comment": "Tout est en ordre", "notify_sender": False}


@pytest.fixture
def effects(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:
    """What a decision sends outside: connector events and notices to the correspondent."""
    from app import mail
    from app.integrations import service as integrations

    sent: dict[str, list] = {"events": [], "completion": [], "rejection": []}

    def queue_event(db, case, event_type):
        sent["events"].append(event_type)
        return []

    monkeypatch.setattr(integrations, "queue_event", queue_event)
    monkeypatch.setattr(
        mail, "queue_completion_notice", lambda case, user_id: sent["completion"].append(1) or True
    )
    monkeypatch.setattr(
        mail,
        "queue_rejection_notice",
        lambda case, user_id, message: sent["rejection"].append(message) or True,
    )
    return sent


def lone_case(
    factory: sessionmaker[Session],
    world: World,
    *,
    status: str = "human_review",
    reason: str = "Décision requise",
    **review,
) -> tuple[str, str]:
    with factory() as db:
        case = make_case(db, world.org, f"MP-{status}-{len(review)}-{reason[:3]}")
        case.status = status
        item = make_review(db, case, **review)
        item.reason = reason
        db.commit()
        return case.id, item.id


@pytest.mark.parametrize("action", ["approve", "reject"])
def test_an_operator_cannot_decide_from_the_case(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict, action: str
) -> None:
    case_id, review_id = lone_case(factory, world)
    response = login(world.operator.id).post(
        f"/api/v1/cases/{case_id}/{action}", json=DECISION, headers=CSRF
    )
    assert response.status_code == 403
    with factory() as db:
        assert db.get(models.Case, case_id).status == "human_review"
        assert db.get(models.HumanReview, review_id).status == "open"
    assert effects["events"] == []


@pytest.mark.parametrize("held", ["assigned_to", "locked_by"])
def test_a_reviewer_cannot_close_a_colleagues_review_from_the_case(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict, held: str
) -> None:
    case_id, review_id = lone_case(factory, world, **{held: world.colleague.id})
    response = login(world.reviewer.id).post(
        f"/api/v1/cases/{case_id}/approve", json=DECISION, headers=CSRF
    )
    assert response.status_code == 409
    assert response.json()["code"] == "review_held_by_another"
    assert "Chloé Collègue" in response.json()["message"]
    with factory() as db:
        assert db.get(models.Case, case_id).status == "human_review"
        assert db.get(models.HumanReview, review_id).status == "open"
    assert effects["events"] == []


def test_a_reviewer_cannot_decide_a_case_with_one_review_held_by_a_colleague(
    world: World, login: Login, effects: dict
) -> None:
    # The shared case of the world carries a review of the reviewer and one of a colleague.
    response = login(world.reviewer.id).post(
        f"/api/v1/cases/{world.case.id}/approve", json=DECISION, headers=CSRF
    )
    assert response.status_code == 409


def test_a_reviewer_decides_from_the_case_what_is_open_to_them(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict
) -> None:
    case_id, review_id = lone_case(factory, world)
    response = login(world.reviewer.id).post(
        f"/api/v1/cases/{case_id}/reject", json=DECISION, headers=CSRF
    )
    assert response.status_code == 200, response.text
    assert response.json()["reviews_resolved"] == 1
    assert response.json()["already_announced"] is False
    with factory() as db:
        review = db.get(models.HumanReview, review_id)
        assert review.status == "resolved"
        assert review.assigned_to == world.reviewer.id
    assert effects["events"] == ["case.rejected"]


def test_a_reviewer_cannot_decide_a_case_without_a_review(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict
) -> None:
    with factory() as db:
        case_id = make_case(db, world.org, "MP-NO-REVIEW").id
    client = login(world.reviewer.id)
    refused = client.post(f"/api/v1/cases/{case_id}/approve", json=DECISION, headers=CSRF)
    assert refused.status_code == 403
    admin = login(world.admin.id)
    assert (
        admin.post(f"/api/v1/cases/{case_id}/approve", json=DECISION, headers=CSRF).status_code
        == 200
    )


# --- 5. approving a warning on a ready case tells nobody twice ---------------------------


def warning_case(factory: sessionmaker[Session], world: World, status: str = "ready"):
    from app.exceptions.service import WARNING_REVIEW_REASON

    return lone_case(
        factory, world, status=status, reason=WARNING_REVIEW_REASON, assigned_to=world.reviewer.id
    )


@pytest.mark.parametrize("status", ["ready", "complete"])
def test_approving_a_warning_on_a_ready_case_sends_nothing_again(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict, status: str
) -> None:
    case_id, review_id = warning_case(factory, world, status)
    client = login(world.reviewer.id)
    client.post(f"/api/v1/reviews/{review_id}/claim", headers=CSRF)
    response = client.post(
        f"/api/v1/reviews/{review_id}/resolve",
        json={"decision": "approved", "comment": "Avertissement vérifié", "notify_sender": True},
        headers=CSRF,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "resolved"
    assert body["decision"] == "approved"
    assert body["already_announced"] is True
    assert body["sender_notified"] is False
    assert "déjà" in body["notice"]
    assert effects == {"events": [], "completion": [], "rejection": []}
    with factory() as db:
        assert db.get(models.Case, case_id).status == "approved"


def test_rejecting_a_warning_on_a_ready_case_keeps_its_effects(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict
) -> None:
    _, review_id = warning_case(factory, world)
    client = login(world.reviewer.id)
    client.post(f"/api/v1/reviews/{review_id}/claim", headers=CSRF)
    response = client.post(
        f"/api/v1/reviews/{review_id}/resolve",
        json={
            "decision": "rejected",
            "comment": "IBAN incohérent",
            "notify_sender": True,
            "sender_message": "Le RIB ne correspond pas.",
        },
        headers=CSRF,
    )
    assert response.status_code == 200, response.text
    assert response.json()["already_announced"] is False
    assert response.json()["sender_notified"] is True
    assert effects == {
        "events": ["case.rejected"],
        "completion": [],
        "rejection": ["Le RIB ne correspond pas."],
    }


def test_approving_a_pipeline_review_keeps_its_effects(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict
) -> None:
    _, review_id = lone_case(factory, world, assigned_to=world.reviewer.id)
    client = login(world.reviewer.id)
    client.post(f"/api/v1/reviews/{review_id}/claim", headers=CSRF)
    response = client.post(
        f"/api/v1/reviews/{review_id}/resolve",
        json={"decision": "approved", "comment": "Tout est en ordre", "notify_sender": True},
        headers=CSRF,
    )
    assert response.status_code == 200, response.text
    assert response.json()["already_announced"] is False
    assert response.json()["notice"] is None
    assert effects["events"] == ["case.approved"]
    assert effects["completion"] == [1]


def test_approving_a_warning_from_the_case_sends_nothing_again(
    world: World, login: Login, factory: sessionmaker[Session], effects: dict
) -> None:
    case_id, _ = warning_case(factory, world)
    response = login(world.reviewer.id).post(
        f"/api/v1/cases/{case_id}/approve",
        json={"comment": "Avertissement vérifié", "notify_sender": True},
        headers=CSRF,
    )
    assert response.status_code == 200, response.text
    assert response.json()["already_announced"] is True
    assert response.json()["sender_notified"] is False
    assert effects == {"events": [], "completion": [], "rejection": []}


# --- 6. a decision is only given to someone who may take it ------------------------------


def test_a_review_is_not_assigned_to_someone_who_cannot_decide(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    url = f"/api/v1/reviews/{world.unassigned.id}/assign"
    with factory() as db:
        inactive = member(db, "reviewer", name="Bob Parti", active=False).id
        service = member(db, "admin", name="Clé API", service=True).id
    for target in (world.operator.id, world.viewer.id, inactive, service):
        refused = client.post(url, json={"assigned_to": target}, headers=CSRF)
        assert refused.status_code == 422, target
        assert refused.json()["code"] == "invalid_assignee"
    assert (
        client.post(url, json={"assigned_to": world.stranger.id}, headers=CSRF).status_code == 404
    )
    with factory() as db:
        assert db.get(models.HumanReview, world.unassigned.id).assigned_to is None
    assert client.post(url, json={"assigned_to": world.admin.id}, headers=CSRF).status_code == 200


def test_assignable_users_for_decisions_leave_operators_out(world: World, login: Login) -> None:
    client = login(world.operator.id)
    names = [
        item["full_name"]
        for item in client.get("/api/v1/users/assignable?for=decisions").json()["items"]
    ]
    assert names == ["Alice Admin", "Chloé Collègue", "Rémi Reviewer"]
    everyone = client.get("/api/v1/users/assignable?for=problems").json()
    assert everyone == client.get("/api/v1/users/assignable").json()
    assert len(everyone["items"]) == 4
    assert client.get("/api/v1/users/assignable?for=other").status_code == 422


def test_assigning_one_incident_validates_the_assignee(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    client = login(world.operator.id)
    url = f"/api/v1/exceptions/{world.case_incident.id}/assign"
    assert client.patch(url, json={"user_id": world.viewer.id}, headers=CSRF).status_code == 422
    assert client.patch(url, json={"user_id": world.stranger.id}, headers=CSRF).status_code == 404
    assert client.patch(url, json={"user_id": "unknown"}, headers=CSRF).status_code == 404
    assigned = client.patch(url, json={"user_id": world.operator.id}, headers=CSRF)
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["assigned_to"] == world.operator.id
    cleared = client.patch(url, json={"user_id": None}, headers=CSRF)
    assert cleared.status_code == 200
    assert cleared.json()["assigned_to"] is None


# --- 7. filters applied before pagination ------------------------------------------------


def test_reviews_to_do_are_filtered_before_pagination(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        for _ in range(3):
            make_review(db, world.case, status="resolved")
    client = login(world.admin.id)
    page = client.get("/api/v1/reviews?status=todo&page_size=2").json()
    assert page["total"] == 3
    assert {item["status"] for item in page["items"]} == {"open"}
    client.post(f"/api/v1/reviews/{world.mine.id}/claim", headers=CSRF)
    todo = ids(login(world.admin.id).get("/api/v1/reviews?status=todo"))
    assert todo == {world.mine.id, world.unassigned.id, world.theirs.id}
    assert ids(login(world.admin.id).get("/api/v1/reviews?status=in_progress")) == {world.mine.id}


def test_reviews_are_searched_by_case_and_filtered_by_case(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        other = make_case(db, world.org, "FAC-2026-777")
        other.title = "Société Élan"
        review = make_review(db, other)
        review_id, other_id = review.id, other.id
    client = login(world.admin.id)
    assert ids(client.get("/api/v1/reviews?q=fac-2026")) == {review_id}
    assert ids(client.get("/api/v1/reviews?q=ÉLAN")) == {review_id}
    assert ids(client.get("/api/v1/reviews?q=introuvable")) == set()
    assert ids(client.get(f"/api/v1/reviews?case_id={other_id}")) == {review_id}
    assert ids(client.get(f"/api/v1/reviews?case_id={world.other_review.case_id}")) == set()


def test_incidents_accept_todo_case_and_label_filters(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        other = make_case(db, world.org, "FAC-2026-778")
        late = make_incident(db, world.org, "sla:x:48h", case=other, kind="sla_breach")
        late.priority = "urgent"
        late.evidence = {"external_reference": "FAC-2026-778", "filename": "releve.pdf"}
        db.commit()
        late_id, other_id = late.id, other.id
    client = login(world.operator.id)
    assert ids(client.get("/api/v1/exceptions?status=todo")) == {world.case_incident.id, late_id}
    assert ids(client.get(f"/api/v1/exceptions?status=&case_id={world.case.id}")) == {
        world.case_incident.id,
        world.closed.id,
    }
    assert ids(client.get(f"/api/v1/exceptions?case_id={other_id}")) == {late_id}
    assert ids(client.get("/api/v1/exceptions?q=délai dépassé")) == {late_id}
    assert ids(client.get("/api/v1/exceptions?q=urgente")) == {late_id}
    assert ids(client.get("/api/v1/exceptions?q=releve.pdf")) == {late_id}
    assert ids(client.get("/api/v1/exceptions?q=traitement interrompu")) == {world.case_incident.id}


# --- 9. words an accountant reads --------------------------------------------------------


def test_messages_name_who_holds_the_item_without_jargon(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    login(world.admin.id).post(f"/api/v1/reviews/{world.unassigned.id}/claim", headers=CSRF)
    taken = login(world.reviewer.id).post(
        f"/api/v1/reviews/{world.unassigned.id}/claim", headers=CSRF
    )
    assert taken.status_code == 409
    assert taken.json()["code"] == "review_assigned_to_another"
    assert taken.json()["message"] == "Cette décision est affectée à Alice Admin"

    base = f"/api/v1/exceptions/{world.case_incident.id}"
    login(world.admin.id).post(f"{base}/lock", headers=CSRF)
    client = login(world.operator.id)
    locked = client.post(f"{base}/lock", headers=CSRF)
    assert locked.status_code == 409
    assert locked.json()["message"] == "Ce problème est déjà pris en charge par Alice Admin."
    refused = client.post(f"{base}/resolve", json={"resolution": "Réglé"}, headers=CSRF)
    assert refused.json()["message"] == "Ce problème est pris en charge par Alice Admin."
    unlock = client.post(f"{base}/unlock", headers=CSRF)
    assert "Alice Admin" in unlock.json()["message"]
    done = login(world.admin.id).post(
        f"{base}/resolve", json={"resolution": "Réglé", "recalculate": False}, headers=CSRF
    )
    assert done.status_code == 200
    with factory() as db:
        messages = set(db.scalars(select(models.AuditEvent.message)))
    assert {"Décision prise en charge", "Problème pris en charge", "Problème réglé"} <= messages
    assert not any(
        word in message.casefold()
        for message in messages
        for word in ("exception", "revue", "verrou")
    )


# --- 10. the refresh only announces what the user can see --------------------------------


@pytest.mark.parametrize(("role", "created"), [("operator", 1), ("reviewer", 1), ("admin", 2)])
def test_refresh_counts_only_what_the_user_can_see(
    world: World, login: Login, factory: sessionmaker[Session], role: str, created: int
) -> None:
    from datetime import timedelta

    with factory() as db:
        late = make_case(db, world.org, "MP-LATE")
        late.status = "incomplete"
        late.received_at = utcnow() - timedelta(days=5)
        db.add(
            models.Mailbox(
                organization_id=world.org,
                name="Facturation",
                email_address="facturation@cabinet.example",
                host="imap.example",
                username="facturation@cabinet.example",
                encrypted_password="x",
                status="failed",
            )
        )
        db.commit()
    client = login(world.user(role).id)
    response = client.post("/api/v1/exceptions/refresh", headers=CSRF)
    assert response.status_code == 200, response.text
    assert response.json() == {"created": created}
    assert client.post("/api/v1/exceptions/refresh", headers=CSRF).json() == {"created": 0}


# --- lists counted, sorted and cut by the database ----------------------------------------


def statements(factory: sessionmaker[Session], call: Callable[[], object]) -> int:
    """How many SQL statements a call sends."""
    from sqlalchemy import event

    seen: list[str] = []

    def record(_conn, _cursor, statement, *_rest) -> None:
        seen.append(statement)

    engine = factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", record)
    try:
        call()
    finally:
        event.remove(engine, "before_cursor_execute", record)
    return len(seen)


def test_incidents_are_sorted_by_the_database(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        order = {}
        for index, (priority, due) in enumerate(
            [("low", 3), ("urgent", None), ("high", 1), ("normal", 2)]
        ):
            item = make_incident(db, world.org, f"sort:{index}", case=world.case)
            item.priority = priority
            item.sla_due_at = utcnow() + timedelta(days=due) if due else None
            order[priority] = item.id
        db.get(models.OperationalException, world.case_incident.id).priority = "normal"
        db.commit()
    client = login(world.operator.id)

    def listed(query: str) -> list[str]:
        response = client.get(f"/api/v1/exceptions?{query}")
        assert response.status_code == 200, response.text
        return [item["id"] for item in response.json()["items"] if item["id"] in order.values()]

    assert listed("sort_by=priority") == [order[key] for key in ("urgent", "high", "normal", "low")]
    assert listed("sort_by=priority&sort_direction=asc") == [
        order[key] for key in ("low", "normal", "high", "urgent")
    ]
    # The nearest deadline first; what has none comes last.
    assert listed("sort_by=sla_due_at&sort_direction=asc") == [
        order[key] for key in ("high", "normal", "low", "urgent")
    ]
    # A column that does not exist is not an error, nor a way to read another one.
    assert len(listed("sort_by=password_hash")) == 4


def test_incident_pages_are_cut_by_the_database(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        for index in range(30):
            make_incident(db, world.org, f"page:{index}", case=world.case)
    client = login(world.operator.id)
    first = client.get("/api/v1/exceptions?page_size=10").json()
    last = client.get("/api/v1/exceptions?page_size=10&page=4").json()
    assert (first["total"], len(first["items"]), len(last["items"])) == (31, 10, 1)
    # The administrator also counts the incident that has no case.
    assert login(world.admin.id).get("/api/v1/exceptions?page_size=1").json()["total"] == 32
    # A page costs the same number of queries whatever it holds.
    assert statements(factory, lambda: client.get("/api/v1/exceptions?page_size=5")) == statements(
        factory, lambda: client.get("/api/v1/exceptions?page_size=25")
    )


def test_a_search_takes_its_wildcards_literally(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        other = make_case(db, world.org, "FAC_100%")
        review, incident = make_review(db, other), make_incident(db, world.org, "w:1", case=other)
        review_id, incident_id = review.id, incident.id
    client = login(world.admin.id)
    assert ids(client.get("/api/v1/reviews?q=100%25")) == {review_id}
    assert ids(client.get("/api/v1/reviews?q=FAC_1")) == {review_id}
    assert ids(client.get("/api/v1/reviews?q=%25")) == {review_id}
    assert ids(client.get("/api/v1/reviews?q=_")) == {review_id}
    assert ids(client.get("/api/v1/exceptions?q=100%25")) == {incident_id}


def test_review_pages_do_not_read_case_by_case(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        for index in range(12):
            make_review(db, make_case(db, world.org, f"MP-N{index}"))
    client = login(world.admin.id)
    page = client.get("/api/v1/reviews?status=todo&page_size=5&page=2").json()
    assert (page["total"], len(page["items"]), page["page"]) == (15, 5, 2)
    assert statements(
        factory, lambda: client.get("/api/v1/reviews?status=todo&page_size=3")
    ) == statements(factory, lambda: client.get("/api/v1/reviews?status=todo&page_size=15"))


def test_the_journal_is_paged_past_its_first_thousand_lines(
    world: World, login: Login, factory: sessionmaker[Session]
) -> None:
    with factory() as db:
        db.add_all(
            models.AuditEvent(
                organization_id=world.org,
                event_type="note",
                entity_type="case",
                entity_id=str(index),
                message=f"Ligne {index}",
            )
            for index in range(1005)
        )
        db.add(
            models.AuditEvent(
                organization_id=world.other_org,
                event_type="note",
                entity_type="case",
                entity_id="x",
                message="Ailleurs",
            )
        )
        db.commit()
    client = login(world.admin.id)
    first = client.get("/api/v1/audit?page_size=100").json()
    assert first["total"] >= 1005 and len(first["items"]) == 100
    last = client.get(f"/api/v1/audit?page_size=100&page={first['total'] // 100 + 1}").json()
    assert len(last["items"]) == first["total"] % 100
    assert "Ailleurs" not in {item["message"] for item in first["items"] + last["items"]}


@pytest.mark.parametrize(
    ("action", "decision", "sentence"),
    [
        ("approve", "approved", "Décision close par l’approbation du dossier"),
        ("reject", "rejected", "Décision close par le rejet du dossier"),
    ],
)
def test_a_decision_taken_from_the_case_is_in_the_history_of_its_review(
    world: World,
    login: Login,
    factory: sessionmaker[Session],
    effects: dict,
    action: str,
    decision: str,
    sentence: str,
) -> None:
    case_id, review_id = lone_case(factory, world)
    client = login(world.reviewer.id)
    response = client.post(f"/api/v1/cases/{case_id}/{action}", json=DECISION, headers=CSRF)
    assert response.status_code == 200, response.text
    # The same line is in the journal of the case, beside « Dossier approuvé / rejeté ».
    told = [event["message"] for event in client.get(f"/api/v1/cases/{case_id}").json()["audit"]]
    assert sentence in told

    (event,) = client.get(f"/api/v1/reviews/{review_id}").json()["history"]

    assert event["event_type"] == "review_decided"
    assert event["message"] == sentence
    assert event["user_id"] == world.reviewer.id and event["case_id"] == case_id
    assert event["previous_value"] == {"status": "open"}
    assert event["new_value"] == {
        "status": "resolved",
        "decision": decision,
        "comment": DECISION["comment"],
    }
