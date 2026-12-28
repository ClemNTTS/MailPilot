"""The suite proves which database each test ran on."""

import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
FAKE = "tests/fakes/sqlite_behind_postgres.py"


def run_the_fake() -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", FAKE],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.postgres_only
def test_a_test_on_sqlite_fails_the_suite_that_runs_on_postgres() -> None:
    done = run_the_fake()
    assert done.returncode == 1, done.stdout[-2000:]
    assert "opened a SQLite database while the suite runs on PostgreSQL" in done.stdout
    assert "0 tests opened a PostgreSQL connection" in done.stdout
    assert "on SQLite behind the suite's back" in done.stdout


def test_the_same_test_passes_when_the_suite_says_sqlite(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    done = run_the_fake()
    assert done.returncode == 0, done.stdout[-2000:]


def test_every_test_of_the_suite_is_collected_from_test_files() -> None:
    # The fake must never join the suite: it would fail it on PostgreSQL.
    assert not Path(BACKEND / FAKE).name.startswith("test_")
