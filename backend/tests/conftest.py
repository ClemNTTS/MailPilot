"""The database the tests run on.

In memory by default: fast, no service to start. With ``TEST_DATABASE_URL`` pointing at a
PostgreSQL that has pgvector, every test runs on it instead, on a schema emptied each
time a test asks for a database. CI does both: SQL that SQLite accepts and PostgreSQL
refuses (a JSON cast, a foreign key left dangling, a text compared to a number) is
caught there.

    docker run -d -e POSTGRES_PASSWORD=test -p 127.0.0.1:15432:5432 pgvector/pgvector:pg16
    TEST_DATABASE_URL=postgresql+psycopg://postgres:test@127.0.0.1:15432/postgres \\
        uv run --extra dev pytest
"""

import os
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.pool import StaticPool

from app.database import Base

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
ON_POSTGRES = TEST_DATABASE_URL.startswith("postgresql")


_given: list[Engine] = []
# Whether the schema in place is the current tables, untouched since they were created.
_current_tables = False


def alone_on_postgres() -> Engine:
    """A new engine on the test database, every other connection to it closed."""
    # A session left open by the previous test would hold its tables against a change.
    while _given:
        _given.pop().dispose()
    engine = create_engine(TEST_DATABASE_URL)
    _given.append(engine)
    with engine.begin() as connection:
        connection.execute(
            text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE datname = current_database() AND pid <> pg_backend_pid()"
            )
        )
    return engine


def empty_postgres() -> Engine:
    """The test database with nothing in it but the vector extension."""
    global _current_tables
    _current_tables = False
    engine = alone_on_postgres()
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    return engine


def current_postgres() -> Engine:
    """The test database with the current tables and no row in them."""
    global _current_tables
    if not _current_tables:
        engine = empty_postgres()
        Base.metadata.create_all(engine)
        _current_tables = True
        return engine
    # Emptying the tables is much faster than building them again for each test.
    engine = alone_on_postgres()
    tables = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
    with engine.begin() as connection:
        connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    return engine


@pytest.fixture
def database_engine() -> Iterator[Engine]:
    """An empty database with the current tables: PostgreSQL when one is given.

    The only way a test gets a database. Nothing is swapped behind its back: a test that
    builds an engine of its own gets exactly the engine it wrote.
    """
    if ON_POSTGRES:
        engine = current_postgres()
    else:
        engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(engine)
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture(autouse=True)
def the_mail_catcher_is_there(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests run without the examples' mail catcher; those about its absence say so."""
    from app import demo

    monkeypatch.setattr(demo, "mail_catcher_reachable", lambda: True)


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """What only PostgreSQL can answer is skipped without it, never faked on SQLite."""
    if ON_POSTGRES:
        return
    skip = pytest.mark.skip(reason="TEST_DATABASE_URL does not point at PostgreSQL")
    for item in items:
        if item.get_closest_marker("postgres_only"):
            item.add_marker(skip)
