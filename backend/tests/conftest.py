"""The database the tests run on.

In memory by default: fast, no service to start. With ``TEST_DATABASE_URL`` pointing at a
PostgreSQL that has pgvector, every test runs on it instead: on the schema the migrations
build, as an installation gets it, emptied each time a test asks for a database. CI does
both: SQL that SQLite accepts and PostgreSQL refuses (a JSON cast, a foreign key left
dangling, a text compared to a number) is caught there.

Nothing is taken on trust. Every connection a test opens is noted with its kind of
database; on PostgreSQL, a test that opens SQLite fails unless it says it is about SQLite
itself (``sqlite_only``), and the run ends on the count of tests that opened PostgreSQL,
which must be every test that touches a database.

    docker run -d -e POSTGRES_PASSWORD=test -p 127.0.0.1:15432:5432 pgvector/pgvector:pg16
    TEST_DATABASE_URL=postgresql+psycopg://postgres:test@127.0.0.1:15432/postgres \\
        uv run --extra dev pytest
"""

import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Connection, Engine, create_engine, event, text
from sqlalchemy.pool import StaticPool

from app.database import Base

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
ON_POSTGRES = TEST_DATABASE_URL.startswith("postgresql")


_given: list[Engine] = []
# Whether the schema in place is the one the migrations built, untouched since.
_migrated = False
BACKEND = Path(__file__).resolve().parents[1]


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
    global _migrated
    _migrated = False
    engine = alone_on_postgres()
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    return engine


def migrated_postgres() -> Engine:
    """The test database as an installation has it, with no row in it.

    Built by ``alembic upgrade head``, not by the models: a column the models have and
    no migration adds is then missing here as it would be in production.
    """
    global _migrated
    if not _migrated:
        empty_postgres().dispose()
        _given.clear()
        done = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=BACKEND,
            env={**os.environ, "DATABASE_URL": TEST_DATABASE_URL},
            capture_output=True,
            text=True,
            check=False,
        )
        assert done.returncode == 0, done.stderr[-2000:]
        _migrated = True
    # Emptying the tables is much faster than migrating again for each test; it also
    # takes away the rows a migration writes, which no test may count on.
    engine = alone_on_postgres()
    tables = ", ".join(f'"{table.name}"' for table in Base.metadata.sorted_tables)
    with engine.begin() as connection:
        connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    return engine


@pytest.fixture
def database_engine() -> Iterator[Engine]:
    """An empty database with the current tables: PostgreSQL, migrated, when one is given.

    The only way a test gets a database. Nothing is swapped behind its back: a test that
    builds an engine of its own gets exactly the engine it wrote.
    """
    if ON_POSTGRES:
        engine = migrated_postgres()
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


# --- What each test really opened -------------------------------------------------------

# The kinds of database the running test opened a connection to.
_opened: set[str] = set()
# Over the run: tests that opened PostgreSQL, tests about SQLite itself, and those caught.
_counts = {"postgresql": 0, "sqlite_only": 0, "database": 0}
_caught: list[str] = []


@event.listens_for(Engine, "engine_connect")
def _note_the_database(connection: Connection) -> None:
    _opened.add(connection.dialect.name)


def believed_on_postgres(opened: set[str], sqlite_only: bool) -> bool:
    """A test that runs on SQLite while the suite says PostgreSQL."""
    return ON_POSTGRES and "sqlite" in opened and not sqlite_only


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_protocol(item: pytest.Item) -> Iterator[None]:
    _opened.clear()
    yield
    sqlite_only = item.get_closest_marker("sqlite_only") is not None
    if _opened:
        _counts["database"] += 1
    if sqlite_only and _opened:
        _counts["sqlite_only"] += 1
    elif "postgresql" in _opened:
        _counts["postgresql"] += 1
    if believed_on_postgres(_opened, sqlite_only):
        _caught.append(item.nodeid)


@pytest.fixture(autouse=True)
def on_the_database_the_suite_says(request: pytest.FixtureRequest) -> Iterator[None]:
    """On PostgreSQL, a test that opened SQLite fails: it proved nothing about PostgreSQL."""
    yield
    if believed_on_postgres(_opened, request.node.get_closest_marker("sqlite_only") is not None):
        pytest.fail(
            "This test opened a SQLite database while the suite runs on PostgreSQL. Take "
            "the database from the `database_engine` fixture, or mark the test "
            "`sqlite_only` if it is about SQLite itself.",
            pytrace=False,
        )


def pytest_terminal_summary(terminalreporter: pytest.TerminalReporter) -> None:
    if not ON_POSTGRES:
        return
    on_application_database = _counts["database"] - _counts["sqlite_only"]
    terminalreporter.write_sep("=", "databases opened")
    terminalreporter.write_line(
        f"{_counts['postgresql']} tests opened a PostgreSQL connection, of "
        f"{on_application_database} that touch the application's database "
        f"({_counts['sqlite_only']} more are about SQLite itself)."
    )
    for nodeid in _caught:
        terminalreporter.write_line(f"on SQLite behind the suite's back: {nodeid}")


def pytest_sessionfinish(session: pytest.Session) -> None:
    # The count is the proof: it must not be possible to read it green and unequal.
    if ON_POSTGRES and _counts["postgresql"] != _counts["database"] - _counts["sqlite_only"]:
        session.exitstatus = pytest.ExitCode.TESTS_FAILED


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """What only PostgreSQL can answer is skipped without it, never faked on SQLite."""
    if ON_POSTGRES:
        return
    skip = pytest.mark.skip(reason="TEST_DATABASE_URL does not point at PostgreSQL")
    for item in items:
        if item.get_closest_marker("postgres_only"):
            item.add_marker(skip)
