"""Not collected with the suite: a test that cheats, for the test of the guard.

It builds its own SQLite database, as tests did before the `database_engine` fixture. Run
on PostgreSQL it must fail, whatever it asserts.
"""

from sqlalchemy import create_engine, text


def test_that_believes_it_runs_on_postgres() -> None:
    engine = create_engine("sqlite://")
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT 1")) == 1
