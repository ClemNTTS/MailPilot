"""Every route asks for a permission, and each permission opens what it says and nothing else."""

import importlib.util
import re
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import Depends
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.database import get_db
from app.main import app
from app.permissions import (
    API_READ,
    PERMISSIONS,
    SERVICE_ROLES,
    SYSTEM_ROLES,
    can,
    permissions_of,
    roles_granting,
)

# Reached without an account: sign-in, the public portal, the OAuth return, health probes.
PUBLIC = {
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/refresh"),
    ("POST", "/api/v1/auth/logout"),
    # A password link is all the person has: forgotten, or not chosen yet.
    ("GET", "/api/v1/auth/options"),
    ("POST", "/api/v1/auth/password/forgot"),
    ("POST", "/api/v1/auth/password/link"),
    ("POST", "/api/v1/auth/password/reset"),
    ("GET", "/api/v1/oauth/{provider_id}/callback"),
    # First run: nobody has an account yet. Both refuse once one exists.
    ("GET", "/api/v1/setup"),
    ("POST", "/api/v1/setup"),
    ("GET", "/api/v1/public/portal/{token}"),
    ("POST", "/api/v1/public/portal/{token}/submit"),
    ("GET", "/api/v1/health/live"),
    ("GET", "/api/v1/health/ready"),
}
# Open to any signed-in account: who am I, my password, the name of my organization.
SIGNED_IN = {
    ("GET", "/api/v1/auth/me"),
    ("POST", "/api/v1/auth/password"),
    ("PATCH", "/api/v1/auth/preferences"),
    ("GET", "/api/v1/organization"),
}


def guard_of(dependant) -> str | None:
    """The permission a route requires, "signed-in" when only an account is, else None."""
    found = None
    for dependency in dependant.dependencies:
        permission = getattr(dependency.call, "permission", None)
        if permission:
            return permission
        if dependency.call is current_user:
            found = "signed-in"
        inner = guard_of(dependency)
        if inner and inner != "signed-in":
            return inner
        found = found or inner
    return found


def routes() -> list[tuple[str, str, str | None]]:
    found = []
    for item in app.routes:
        for route in getattr(getattr(item, "original_router", None), "routes", [item]):
            if isinstance(route, APIRoute):
                for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                    found.append((method, route.path, guard_of(route.dependant)))
    return found


GUARDED = [(method, path, guard) for method, path, guard in routes() if guard in PERMISSIONS]


@pytest.fixture
def factory(database_engine):
    return sessionmaker(database_engine, expire_on_commit=False)


class World:
    def __init__(self, factory: sessionmaker) -> None:
        self.factory = factory
        self.acting: str | None = None

    def organization(self, slug: str = "acme") -> str:
        with self.factory() as db:
            item = models.Organization(name=slug, slug=slug)
            db.add(item)
            db.commit()
            return item.id

    def role(self, organization_id: str, name: str, permissions: set[str]) -> models.Role:
        with self.factory() as db:
            item = models.Role(
                organization_id=organization_id,
                key=f"r_{name.casefold().replace(' ', '_')[:20]}",
                name=name,
                permissions=sorted(permissions),
            )
            db.add(item)
            db.commit()
            return item

    def user(self, organization_id: str, role: str, name: str = "") -> str:
        with self.factory() as db:
            item = models.User(
                organization_id=organization_id,
                email=f"{name or role}-{organization_id[:6]}@acme.example",
                full_name=name or role,
                password_hash="x",
                role=role,
            )
            db.add(item)
            db.commit()
            return item.id

    def client(self, user_id: str) -> TestClient:
        self.acting = user_id
        client = TestClient(app, raise_server_exceptions=False)
        client.cookies.set("csrf_token", "test-csrf")
        client.headers.update({"x-csrf-token": "test-csrf"})
        return client

    def events(self, organization_id: str) -> list[models.AuditEvent]:
        with self.factory() as db:
            return list(
                db.scalars(
                    select(models.AuditEvent)
                    .where(models.AuditEvent.organization_id == organization_id)
                    .order_by(models.AuditEvent.created_at)
                )
            )


@pytest.fixture
def world(factory):
    item = World(factory)

    def override_db():
        with factory() as db:
            yield db

    def override_user(db: Session = Depends(get_db)):
        return db.get(models.User, item.acting)

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        yield item
    finally:
        app.dependency_overrides.clear()


def concrete(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "missing", path)


def test_every_route_declares_who_may_call_it() -> None:
    undeclared = [
        (method, path)
        for method, path, guard in routes()
        if guard not in PERMISSIONS
        and (method, path) not in PUBLIC
        and (method, path) not in SIGNED_IN
    ]
    assert undeclared == []
    assert {(m, p) for m, p, guard in routes() if guard is None} == PUBLIC
    assert {(m, p) for m, p, guard in routes() if guard == "signed-in"} == SIGNED_IN


def test_every_permission_guards_at_least_one_thing() -> None:
    used = {guard for _, _, guard in GUARDED}
    # These five change what a guarded route shows or accepts, they open no route alone.
    inner = {
        "views.share",
        "decisions.see_all",
        "decisions.override",
        "incidents.see_technical",
        "incidents.override",
    }
    assert used | inner == set(PERMISSIONS)
    assert not used & inner


@pytest.mark.parametrize(("method", "path", "permission"), GUARDED)
def test_a_route_refuses_whoever_lacks_its_permission(world, method, path, permission) -> None:
    org = world.organization()
    role = world.role(org, "Tout sauf un", set(PERMISSIONS) - {permission})
    client = world.client(world.user(org, role.key))

    response = client.request(method, concrete(path))

    assert response.status_code == 403, (method, path, response.text)
    assert response.json()["code"] == "unauthorized_action"


@pytest.mark.parametrize("permission", sorted({guard for _, _, guard in GUARDED}))
def test_a_permission_alone_passes_the_guard(world, factory, permission) -> None:
    org = world.organization()
    role = world.role(org, "Un seul droit", {permission})
    user_id = world.user(org, role.key)

    def nested(dependant):
        for dependency in dependant.dependencies:
            yield dependency.call
            yield from nested(dependency)

    guards = {
        call
        for item in app.routes
        for route in getattr(getattr(item, "original_router", None), "routes", [item])
        if isinstance(route, APIRoute)
        for call in nested(route.dependant)
        if getattr(call, "permission", None) == permission
    }
    assert guards
    with factory() as db:
        user = db.get(models.User, user_id)
        assert permissions_of(user) == {permission}
        for guard in guards:
            assert guard(user) is user


# Lists that read the database only: safe to call for real, with one permission each.
READ_ONLY_LISTS = [
    ("/api/v1/cases", "cases.view"),
    ("/api/v1/cases/views", "cases.view"),
    ("/api/v1/case-types", "case_types.view"),
    ("/api/v1/case-type-catalog", "case_types.view"),
    ("/api/v1/templates", "templates.view"),
    ("/api/v1/procedures", "procedures.view"),
    ("/api/v1/sandbox/runs", "sandbox.view"),
    ("/api/v1/reviews", "work.view"),
    ("/api/v1/exceptions", "work.view"),
    ("/api/v1/work/summary", "work.view"),
    ("/api/v1/users/assignable", "work.view"),
    ("/api/v1/metrics", "dashboard.view"),
    ("/api/v1/users", "users.manage"),
    ("/api/v1/roles", "users.manage"),
    ("/api/v1/api-keys", "api_keys.manage"),
    ("/api/v1/audit", "audit.view"),
    ("/api/v1/mailboxes", "mailboxes.manage"),
    ("/api/v1/integrations/connectors", "integrations.manage"),
    ("/api/v1/settings", "settings.manage"),
]


@pytest.mark.parametrize(("path", "permission"), READ_ONLY_LISTS)
def test_a_permission_alone_opens_its_list(world, path, permission) -> None:
    org = world.organization()
    role = world.role(org, "Un seul droit", {permission})

    response = world.client(world.user(org, role.key)).get(path)

    assert response.status_code == 200, response.text


def test_the_shipped_roles_keep_their_place() -> None:
    admin, reviewer, operator, viewer = (
        SYSTEM_ROLES[key][2] for key in ("admin", "reviewer", "operator", "viewer")
    )
    assert admin == set(PERMISSIONS)
    assert viewer < reviewer and viewer < operator
    assert "decisions.decide" in reviewer and "decisions.decide" not in operator
    assert "decisions.assign" in operator and "decisions.assign" not in reviewer
    # A reader looks: no file leaves the application through them.
    assert not viewer & {"cases.download", "cases.export", "work.view", "sandbox.view"}
    # A read-only API key feeds another system: it still exports and downloads.
    assert SERVICE_ROLES[API_READ] == viewer | {"cases.download", "cases.export"}
    assert not SERVICE_ROLES[API_READ] & {"cases.edit", "users.manage"}


def test_an_unknown_role_grants_nothing(factory, world) -> None:
    org = world.organization()
    user_id = world.user(org, "r_gone")
    with factory() as db:
        assert permissions_of(db.get(models.User, user_id)) == frozenset()
    assert world.client(user_id).get("/api/v1/cases").status_code == 403


def test_a_custom_role_of_another_organization_grants_nothing(factory, world) -> None:
    ours, theirs = world.organization("ours"), world.organization("theirs")
    role = world.role(theirs, "Chez eux", {"cases.view"})
    intruder = world.user(ours, role.key)

    assert world.client(intruder).get("/api/v1/cases").status_code == 403
    with factory() as db:
        assert role.key not in roles_granting(db, ours, "cases.view")
        assert role.key in roles_granting(db, theirs, "cases.view")


def test_a_permission_the_catalogue_dropped_is_ignored(factory, world) -> None:
    org = world.organization()
    role = world.role(org, "Ancien", {"cases.view", "gone.permission"})
    with factory() as db:
        user = db.get(models.User, world.user(org, role.key))
        assert permissions_of(user) == {"cases.view"}
        assert not can(user, "gone.permission")


def test_a_change_of_rights_applies_to_the_next_request(factory, world) -> None:
    org = world.organization()
    role = world.role(org, "Mobile", {"cases.view"})
    client = world.client(world.user(org, role.key))
    assert client.get("/api/v1/cases").status_code == 200

    with factory() as db:
        db.get(models.Role, role.id).permissions = []
        db.commit()

    assert client.get("/api/v1/cases").status_code == 403


def test_the_session_tells_the_screens_what_to_show(world) -> None:
    org = world.organization()
    role = world.role(org, "Comptable", {"cases.view", "cases.edit"})

    body = world.client(world.user(org, role.key)).get("/api/v1/auth/me").json()

    assert body["role"] == role.key and body["role_name"] == "Comptable"
    assert body["permissions"] == ["cases.view", "cases.edit"]


def test_the_cost_of_the_engine_stays_with_who_administers(world) -> None:
    org = world.organization()

    assert world.client(world.user(org, "viewer")).get("/api/v1/metrics").json()["ai"] is None
    assert world.client(world.user(org, "admin")).get("/api/v1/metrics").json()["ai"] is not None


# --- managing roles -----------------------------------------------------------------------


def test_an_administrator_creates_changes_and_removes_a_role(world) -> None:
    org = world.organization()
    client = world.client(world.user(org, "admin"))

    created = client.post(
        "/api/v1/roles",
        json={
            "name": " Comptable ",
            "description": "",
            "permissions": ["cases.edit", "cases.view"],
        },
    )
    assert created.status_code == 201, created.text
    role = created.json()
    assert role["name"] == "Comptable" and role["system"] is False and role["users"] == 0
    assert role["permissions"] == ["cases.view", "cases.edit"]

    listed = client.get("/api/v1/roles").json()
    assert [item["key"] for item in listed["items"][:4]] == list(SYSTEM_ROLES)
    assert all(item["system"] for item in listed["items"][:4])
    assert listed["items"][4]["id"] == role["id"]
    assert [item["key"] for item in listed["permissions"]] == list(PERMISSIONS)
    assert listed["grantable"] == list(PERMISSIONS)

    changed = client.patch(
        f"/api/v1/roles/{role['id']}",
        json={"name": "Comptable", "description": "Saisie", "permissions": ["cases.view"]},
    )
    assert changed.status_code == 200 and changed.json()["permissions"] == ["cases.view"]

    assert client.delete(f"/api/v1/roles/{role['id']}").status_code == 204
    assert len(client.get("/api/v1/roles").json()["items"]) == 4

    events = [event for event in world.events(org) if event.entity_type == "role"]
    assert [event.event_type for event in events] == [
        "role_created",
        "role_updated",
        "role_deleted",
    ]
    assert events[1].previous_value == {
        "name": "Comptable",
        "permissions": ["cases.view", "cases.edit"],
    }
    assert events[1].new_value == {"name": "Comptable", "permissions": ["cases.view"]}
    assert events[2].previous_value["permissions"] == ["cases.view"]


def test_the_shipped_roles_cannot_be_changed_or_removed(world) -> None:
    client = world.client(world.user(world.organization(), "admin"))
    body = {"name": "Lecteur +", "description": "", "permissions": list(PERMISSIONS)}

    for key in SYSTEM_ROLES:
        assert client.patch(f"/api/v1/roles/{key}", json=body).status_code == 403
        assert client.delete(f"/api/v1/roles/{key}").status_code == 403
        assert client.delete(f"/api/v1/roles/{key}").json()["code"] == "system_role_locked"


def test_a_role_needs_a_free_name_and_known_permissions(world) -> None:
    client = world.client(world.user(world.organization(), "admin"))

    taken = client.post(
        "/api/v1/roles", json={"name": "lecteur", "description": "", "permissions": []}
    )
    unknown = client.post(
        "/api/v1/roles", json={"name": "Neuf", "description": "", "permissions": ["cases.fly"]}
    )
    blank = client.post("/api/v1/roles", json={"name": "   ", "description": "", "permissions": []})

    assert taken.status_code == 409 and taken.json()["code"] == "role_name_taken"
    assert unknown.status_code == 422 and unknown.json()["code"] == "unknown_permission"
    assert blank.status_code == 422


def test_a_role_still_carried_cannot_be_removed(world) -> None:
    org = world.organization()
    role = world.role(org, "Comptable", {"cases.view"})
    world.user(org, role.key, "sam")
    client = world.client(world.user(org, "admin"))

    refused = client.delete(f"/api/v1/roles/{role.id}")

    assert refused.status_code == 409 and refused.json()["code"] == "role_in_use"
    assert refused.json()["detail"] == {"users": 1}
    assert client.get("/api/v1/roles").json()["items"][4]["users"] == 1


def test_a_deactivated_account_still_holds_its_role(factory, world) -> None:
    org = world.organization()
    role = world.role(org, "Comptable", {"cases.view"})
    holder = world.user(org, role.key, "sam")
    with factory() as db:
        db.get(models.User, holder).is_active = False
        db.commit()

    refused = world.client(world.user(org, "admin")).delete(f"/api/v1/roles/{role.id}")

    assert refused.status_code == 409


def test_roles_stay_inside_their_organization(world) -> None:
    ours, theirs = world.organization("ours"), world.organization("theirs")
    foreign = world.role(theirs, "Chez eux", {"cases.view"})
    client = world.client(world.user(ours, "admin"))
    body = {"name": "Pris", "description": "", "permissions": []}

    assert foreign.id not in [item["id"] for item in client.get("/api/v1/roles").json()["items"]]
    assert client.patch(f"/api/v1/roles/{foreign.id}", json=body).status_code == 403
    assert client.delete(f"/api/v1/roles/{foreign.id}").status_code == 403
    # The same name is free in another organization.
    assert (
        client.post(
            "/api/v1/roles", json={"name": "Chez eux", "description": "", "permissions": []}
        ).status_code
        == 201
    )
    # And its key opens nothing here.
    created = client.post(
        "/api/v1/users",
        json={
            "email": "x@ours.example",
            "full_name": "X",
            "role": foreign.key,
            "password": "un-mot-de-passe-long",
        },
    )
    assert created.status_code == 422 and created.json()["code"] == "unknown_role"


# --- no way up ----------------------------------------------------------------------------


def manager(world: World, org: str) -> TestClient:
    """Someone who manages accounts and roles without being an administrator."""
    role = world.role(org, "Responsable", {"users.manage", "cases.view"})
    return world.client(world.user(org, role.key, "responsable"))


def test_nobody_hands_out_a_right_they_do_not_hold(world) -> None:
    org = world.organization()
    client = manager(world, org)

    beyond = client.post(
        "/api/v1/roles",
        json={"name": "Super", "description": "", "permissions": ["settings.manage"]},
    )
    within = client.post(
        "/api/v1/roles", json={"name": "Lecture", "description": "", "permissions": ["cases.view"]}
    )

    assert beyond.status_code == 403
    assert beyond.json()["code"] == "permission_beyond_own"
    assert beyond.json()["detail"] == ["settings.manage"]
    assert within.status_code == 201
    assert client.get("/api/v1/roles").json()["grantable"] == ["cases.view", "users.manage"]


def test_a_role_above_its_editor_is_out_of_reach(world) -> None:
    org = world.organization()
    strong = world.role(org, "Fort", {"cases.view", "settings.manage"})
    client = manager(world, org)

    reduced = client.patch(
        f"/api/v1/roles/{strong.id}",
        json={"name": "Fort", "description": "", "permissions": ["cases.view"]},
    )

    assert reduced.status_code == 403
    assert client.delete(f"/api/v1/roles/{strong.id}").status_code == 403


def test_nobody_gives_a_role_stronger_than_their_own(world) -> None:
    org = world.organization()
    client = manager(world, org)
    account = {"email": "n@acme.example", "full_name": "N", "password": "un-mot-de-passe-long"}

    as_admin = client.post("/api/v1/users", json={**account, "role": "admin"})
    as_viewer = client.post("/api/v1/users", json={**account, "role": "viewer"})

    # The reader's role holds rights the manager lacks too: only what one holds is given.
    assert as_admin.status_code == 403 and as_viewer.status_code == 403
    weak = world.role(org, "Lecture", {"cases.view"})
    created = client.post("/api/v1/users", json={**account, "role": weak.key})
    assert created.status_code == 200 and created.json()["role_name"] == "Lecture"
    promoted = client.patch(f"/api/v1/users/{created.json()['id']}", json={"role": "admin"})
    assert promoted.status_code == 403


def test_an_account_above_its_manager_is_out_of_reach(world) -> None:
    org = world.organization()
    boss = world.user(org, "admin", "boss")
    client = manager(world, org)

    for change in ({"password": "un-autre-mot-de-passe"}, {"is_active": False}, {"role": "viewer"}):
        refused = client.patch(f"/api/v1/users/{boss}", json=change)
        assert refused.status_code == 403, change
        assert refused.json()["code"] == "permission_beyond_own"


def test_there_is_always_an_administrator_left(world) -> None:
    org = world.organization()
    only = world.user(org, "admin", "seule")
    client = world.client(only)

    demoted = client.patch(f"/api/v1/users/{only}", json={"role": "viewer"})

    assert demoted.status_code == 400
    assert demoted.json()["code"] == "last_admin_required"
    assert client.get("/api/v1/auth/me").json()["role"] == "admin"


def test_a_change_of_role_is_written_in_the_journal(world) -> None:
    org = world.organization()
    client = world.client(world.user(org, "admin"))
    target = world.user(org, "viewer", "cible")

    assert client.patch(f"/api/v1/users/{target}", json={"role": "operator"}).status_code == 200
    assert client.patch(f"/api/v1/users/{target}", json={"full_name": "Cible"}).status_code == 200

    changes = [e for e in world.events(org) if e.event_type == "user_role_changed"]
    assert len(changes) == 1 and changes[0].entity_id == target
    assert changes[0].previous_value == {"role": "viewer"}
    assert changes[0].new_value == {"role": "operator"}


def test_work_is_given_to_whoever_holds_the_right(world) -> None:
    org = world.organization()
    decider = world.role(org, "Décideur", {"work.view", "decisions.decide"})
    world.user(org, decider.key, "dana")
    world.user(org, "operator", "omar")
    world.user(org, "viewer", "vera")
    client = world.client(world.user(org, "admin", "alix"))

    deciders = client.get("/api/v1/users/assignable?for=decisions").json()["items"]
    handlers = client.get("/api/v1/users/assignable?for=problems").json()["items"]

    assert [item["full_name"] for item in deciders] == ["alix", "dana"]
    assert [item["full_name"] for item in handlers] == ["alix", "omar"]


# --- found by the independent review -------------------------------------------------------


def review_of(factory, org: str, **fields) -> tuple[str, str]:
    with factory() as db:
        kind = models.CaseType(organization_id=org, family_id="t", name="T", is_active=True)
        db.add(kind)
        db.flush()
        case = models.Case(
            organization_id=org,
            case_type_id=kind.id,
            external_reference="SUP-1",
            title="Dossier",
            sender_email="a@b.example",
            status="human_review",
        )
        db.add(case)
        db.flush()
        review = models.HumanReview(case_id=case.id, reason="warning", **fields)
        db.add(review)
        db.commit()
        return case.id, review.id


def test_a_key_never_carries_more_than_its_maker(world) -> None:
    org = world.organization()
    role = world.role(org, "Clés", {"api_keys.manage"})
    client = world.client(world.user(org, role.key))

    for scope in ("write", "read"):
        refused = client.post("/api/v1/api-keys", json={"name": "ERP", "scope": scope})
        assert refused.status_code == 403, scope
        assert refused.json()["code"] == "permission_beyond_own"
    admin = world.client(world.user(org, "admin"))
    assert admin.post("/api/v1/api-keys", json={"name": "ERP", "scope": "write"}).status_code == 201


def test_the_identity_behind_a_key_is_not_an_account(factory, world) -> None:
    org = world.organization()
    admin = world.client(world.user(org, "admin"))
    assert admin.post("/api/v1/api-keys", json={"name": "ERP", "scope": "read"}).status_code == 201
    with factory() as db:
        service = db.scalar(select(models.User).where(models.User.is_service.is_(True)))

    for change in ({"password": "un-mot-de-passe-long"}, {"role": "admin"}, {"is_active": False}):
        assert admin.patch(f"/api/v1/users/{service.id}", json=change).status_code == 404, change

    with factory() as db:
        stored = db.get(models.User, service.id)
        assert stored.role == API_READ and stored.is_active
        from app.security import hash_password

        stored.password_hash = hash_password("un-mot-de-passe-long")
        db.commit()
    signed_in = TestClient(app).post(
        "/api/v1/auth/login", json={"email": service.email, "password": "un-mot-de-passe-long"}
    )
    assert signed_in.status_code == 401


def test_seeing_everything_does_not_mean_deciding_for_others(factory, world) -> None:
    org = world.organization()
    colleague = world.user(org, "reviewer", "colleague")
    case_id, review_id = review_of(
        factory, org, status="in_progress", assigned_to=colleague, locked_by=colleague
    )
    watcher = world.role(
        org, "Voit tout", {"cases.view", "work.view", "decisions.decide", "decisions.see_all"}
    )
    client = world.client(world.user(org, watcher.key, "watcher"))

    assert client.get(f"/api/v1/reviews/{review_id}").status_code == 200
    assert client.post(
        f"/api/v1/cases/{case_id}/approve", json={"comment": "Vu, conforme"}
    ).status_code in {403, 409}
    assert client.post(f"/api/v1/reviews/{review_id}/release").status_code in {403, 409}
    assert client.post(f"/api/v1/reviews/{review_id}/claim").status_code in {403, 409}
    with factory() as db:
        stored = db.get(models.HumanReview, review_id)
        assert stored.status == "in_progress" and stored.locked_by == colleague


def test_one_assigns_only_what_one_may_see(factory, world) -> None:
    org = world.organization()
    colleague = world.user(org, "reviewer", "colleague")
    _, review_id = review_of(
        factory, org, status="in_progress", assigned_to=colleague, locked_by=colleague
    )
    blind = world.role(org, "Répartit", {"work.view", "decisions.assign"})
    me = world.user(org, blind.key, "blind")
    client = world.client(me)

    assigned = client.post(f"/api/v1/reviews/{review_id}/assign", json={"assigned_to": colleague})
    raised = client.patch(f"/api/v1/reviews/{review_id}/priority", json={"priority": "urgent"})

    assert assigned.status_code == 403 and raised.status_code == 403
    with factory() as db:
        stored = db.get(models.HumanReview, review_id)
        assert stored.locked_by == colleague and stored.status == "in_progress"


def test_an_address_taken_elsewhere_is_refused_like_any_other(world) -> None:
    ours, theirs = world.organization("ours"), world.organization("theirs")
    with world.factory() as db:
        taken = db.get(models.User, world.user(theirs, "viewer", "taken")).email
    client = world.client(world.user(ours, "admin"))

    refused = client.post(
        "/api/v1/users",
        json={
            "email": taken,
            "full_name": "X",
            "role": "viewer",
            "password": "un-mot-de-passe-long",
        },
    )

    assert refused.status_code == 409 and refused.json()["code"] == "user_email_already_exists"


def test_a_role_name_cannot_pass_for_another(world) -> None:
    client = world.client(world.user(world.organization(), "admin"))

    for name in ("Administrateur\u200b", "Administrateur.", " lecteur ", "RELECTEUR !", "\u200b"):
        refused = client.post(
            "/api/v1/roles", json={"name": name, "description": "", "permissions": []}
        )
        assert refused.status_code in {409, 422}, repr(name)


def test_an_empty_change_touches_nothing(world) -> None:
    org = world.organization()
    client = world.client(world.user(org, "admin"))
    target = world.user(org, "viewer", "cible")

    for change in ({"role": None}, {"is_active": None}, {"full_name": None}):
        assert client.patch(f"/api/v1/users/{target}", json=change).status_code == 200, change


def test_a_new_password_closes_the_sessions_and_is_journaled(factory, world) -> None:
    org = world.organization()
    client = world.client(world.user(org, "admin"))
    target = world.user(org, "viewer", "cible")
    with factory() as db:
        from app.database import utcnow as now
        from datetime import timedelta

        db.add(
            models.AuthSession(
                user_id=target, refresh_jti_hash="h", expires_at=now() + timedelta(days=1)
            )
        )
        db.commit()

    changed = client.patch(f"/api/v1/users/{target}", json={"password": "un-mot-de-passe-long"})

    assert changed.status_code == 200
    with factory() as db:
        assert db.scalar(select(models.AuthSession.revoked_at)) is not None
    event = [e for e in world.events(org) if e.event_type == "user_updated"][-1]
    assert event.new_value["password_changed"] is True
    assert "password" not in str(event.previous_value)


# --- migration ----------------------------------------------------------------------------

MIGRATION = Path(__file__).parents[1] / "alembic" / "versions" / "0043_custom_roles.py"
spec = importlib.util.spec_from_file_location("migration_0043", MIGRATION)
assert spec and spec.loader
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def run(engine, step) -> None:
    with engine.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            step()


@pytest.mark.sqlite_only
def test_the_migration_goes_up_and_comes_back(monkeypatch, tmp_path) -> None:
    # A file of its own: this step is played on bare SQLite tables (and read back through
    # sqlite_master), whatever the database the rest of the suite runs on.
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.db'}", poolclass=StaticPool)
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE organizations (id VARCHAR(36) PRIMARY KEY)"))
        connection.execute(
            text(
                "CREATE TABLE users (id VARCHAR(36) PRIMARY KEY, role VARCHAR(30), is_service BOOLEAN)"
            )
        )
        connection.execute(
            text(
                "INSERT INTO users VALUES ('person', 'viewer', false), ('key', 'viewer', true), "
                "('writer', 'operator', true)"
            )
        )

    run(engine, migration.upgrade)
    run(engine, migration.upgrade)  # a second run finds its work done

    with engine.begin() as connection:
        roles = dict(connection.execute(text("SELECT id, role FROM users")).all())
        assert roles == {"person": "viewer", "key": "api_read", "writer": "operator"}
        connection.execute(text("UPDATE users SET role = 'r_custom' WHERE id = 'person'"))

    run(engine, migration.downgrade)

    with engine.begin() as connection:
        roles = dict(connection.execute(text("SELECT id, role FROM users")).all())
        assert roles == {"person": "viewer", "key": "viewer", "writer": "operator"}
        tables = connection.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))
        assert "roles" not in {name for (name,) in tables}
