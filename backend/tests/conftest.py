"""The database the tests run on.

In memory by default: fast, no service to start. With ``TEST_DATABASE_URL`` pointing at a
PostgreSQL that has pgvector, the tests that ask for ``database_engine`` run on it
instead, on a schema emptied before each test. CI does both: SQL that SQLite accepts and
PostgreSQL refuses (a JSON cast, a foreign key left dangling) is caught there.

    docker run -d -e POSTGRES_PASSWORD=test -p 127.0.0.1:15432:5432 pgvector/pgvector:pg16
    TEST_DATABASE_URL=postgresql+psycopg://postgres:test@127.0.0.1:15432/postgres \\
        uv run --extra dev pytest -m postgres
"""

import os
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.pool import StaticPool

from app.database import Base

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
ON_POSTGRES = TEST_DATABASE_URL.startswith("postgresql")


def empty_postgres() -> Engine:
    """The test database with nothing in it but the vector extension."""
    engine = create_engine(TEST_DATABASE_URL)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    return engine


@pytest.fixture
def database_engine() -> Iterator[Engine]:
    """An empty database with the current tables: PostgreSQL when one is given."""
    if ON_POSTGRES:
        engine = empty_postgres()
    else:
        engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
    Base.metadata.create_all(engine)
    try:
        yield engine
    finally:
        engine.dispose()


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """What only PostgreSQL can answer is skipped without it, never faked on SQLite."""
    if ON_POSTGRES:
        return
    skip = pytest.mark.skip(reason="TEST_DATABASE_URL does not point at PostgreSQL")
    for item in items:
        if item.get_closest_marker("postgres_only"):
            item.add_marker(skip)
