"""The colour theme a person chooses is kept with their account."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app import models
from test_permissions import factory, world  # noqa: F401  (fixtures)

MIGRATION = Path(__file__).parents[1] / "alembic" / "versions" / "0044_user_theme.py"


def test_a_theme_follows_its_account_and_no_other(factory, world) -> None:  # noqa: F811
    org = world.organization()
    neighbour = world.user(org, "viewer", "other")
    me = world.user(org, "viewer", "mine")
    client = world.client(me)
    assert client.get("/api/v1/auth/me").json()["theme"] == "system"

    chosen = client.patch("/api/v1/auth/preferences", json={"theme": "theme-ocean"})

    assert chosen.status_code == 200 and chosen.json() == {"theme": "theme-ocean"}
    assert client.get("/api/v1/auth/me").json()["theme"] == "theme-ocean"
    with factory() as db:
        assert db.get(models.User, neighbour).theme == "system"


def test_an_unknown_theme_is_refused(world) -> None:  # noqa: F811
    client = world.client(world.user(world.organization(), "viewer"))

    assert client.patch("/api/v1/auth/preferences", json={"theme": "neon"}).status_code == 422
    assert client.get("/api/v1/auth/me").json()["theme"] == "system"


def test_the_migration_goes_up_twice_and_comes_back() -> None:
    spec = importlib.util.spec_from_file_location("migration_0044", MIGRATION)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)"))
        connection.execute(sa.text("INSERT INTO users (id) VALUES ('u1')"))
        operations = Operations(MigrationContext.configure(connection))
        migration.op = operations

        migration.upgrade()
        migration.upgrade()
        assert connection.execute(sa.text("SELECT theme FROM users")).scalar() == "system"

        migration.downgrade()
        columns = {column["name"] for column in sa.inspect(connection).get_columns("users")}
        assert columns == {"id"}
