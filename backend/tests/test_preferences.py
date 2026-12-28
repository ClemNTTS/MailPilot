"""How a person reads the screens — mode, colours, language — is kept with their account."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app import models
from test_permissions import factory, world  # noqa: F401  (fixtures)

VERSIONS = Path(__file__).parents[1] / "alembic" / "versions"
DEFAULTS = {"theme": "system", "theme_light": "light", "theme_dark": "dark", "language": None}


def migration(name: str, connection: sa.Connection):
    spec = importlib.util.spec_from_file_location(name, VERSIONS / f"{name}.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.op = Operations(MigrationContext.configure(connection))
    return module


def preferences(client) -> dict:
    body = client.get("/api/v1/auth/me").json()
    return {key: body[key] for key in DEFAULTS}


def test_preferences_follow_their_account_and_no_other(factory, world) -> None:  # noqa: F811
    org = world.organization()
    neighbour = world.user(org, "viewer", "other")
    client = world.client(world.user(org, "viewer", "mine"))
    assert preferences(client) == DEFAULTS

    chosen = client.patch("/api/v1/auth/preferences", json={"theme_light": "theme-peony"})

    assert chosen.status_code == 200
    assert chosen.json() == DEFAULTS | {"theme_light": "theme-peony"}
    assert preferences(client) == DEFAULTS | {"theme_light": "theme-peony"}
    with factory() as db:
        assert db.get(models.User, neighbour).theme_light == "light"


def test_each_side_keeps_its_colour_whatever_the_mode(world) -> None:  # noqa: F811
    client = world.client(world.user(world.organization(), "viewer"))

    client.patch("/api/v1/auth/preferences", json={"theme_light": "theme-peony"})
    client.patch("/api/v1/auth/preferences", json={"theme_dark": "theme-aurora"})
    client.patch("/api/v1/auth/preferences", json={"theme": "dark"})
    client.patch("/api/v1/auth/preferences", json={"theme": "system", "language": "en"})

    assert preferences(client) == {
        "theme": "system",
        "theme_light": "theme-peony",
        "theme_dark": "theme-aurora",
        "language": "en",
    }


def test_a_value_out_of_its_list_is_refused(world) -> None:  # noqa: F811
    client = world.client(world.user(world.organization(), "viewer"))

    for body in (
        {"theme": "theme-ocean"},  # a colour is not a mode
        {"theme_light": "theme-midnight"},  # a dark colour on the light side
        {"theme_dark": "light"},
        {"theme_light": "neon"},
        {"language": "de"},
    ):
        assert client.patch("/api/v1/auth/preferences", json=body).status_code == 422, body
    assert preferences(client) == DEFAULTS


@pytest.mark.sqlite_only
def test_the_migrations_go_up_twice_and_come_back(tmp_path: Path) -> None:
    # A file of its own: these steps are played on a bare SQLite table, whatever the
    # database the rest of the suite runs on.
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'migrations.db'}")
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)"))
        connection.execute(sa.text("INSERT INTO users (id) VALUES ('ocean'), ('ember'), ('sys')"))
        steps = [
            migration(name, connection)
            for name in ("0044_user_theme", "0045_user_language", "0046_theme_pair")
        ]
        steps[0].upgrade()
        connection.execute(sa.text("UPDATE users SET theme = 'theme-ocean' WHERE id = 'ocean'"))
        connection.execute(sa.text("UPDATE users SET theme = 'theme-ember' WHERE id = 'ember'"))
        for step in steps * 2:
            step.upgrade()

        rows = connection.execute(
            sa.text("SELECT id, theme, theme_light, theme_dark, language FROM users ORDER BY id")
        ).all()
        assert rows == [
            ("ember", "dark", "light", "theme-ember", None),
            ("ocean", "light", "theme-ocean", "dark", None),
            ("sys", "system", "light", "dark", None),
        ]

        steps[2].downgrade()
        themes = connection.execute(sa.text("SELECT id, theme FROM users ORDER BY id")).all()
        assert themes == [("ember", "theme-ember"), ("ocean", "theme-ocean"), ("sys", "system")]
        steps[1].downgrade()
        steps[0].downgrade()
        columns = {column["name"] for column in sa.inspect(connection).get_columns("users")}
        assert columns == {"id"}
