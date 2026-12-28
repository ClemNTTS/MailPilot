"""A worker killed while it treats a case, with a real broker: Redis hands the task out
again, a real Celery worker finishes the case, and one e-mail reaches the mail server.

``test_worker_death.py`` proves what the task does when it is run a second time; this
file proves that it *is* run a second time, by the broker and nobody else. It needs a
Redis and a mail catcher, and Celery's process pool, which Windows does not have:

    BROKER_TEST_REDIS_URL=redis://localhost:6379/5 \\
    BROKER_TEST_SMTP=localhost:1025 BROKER_TEST_MAILPIT=http://localhost:8025 \\
        uv run --extra dev pytest tests/test_worker_death_with_broker.py

Without these three variables the tests are skipped; the CI sets them in a step of its
own and counts the tests that passed.
"""

import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
import redis
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session
from test_worker_death import KEY, a_case_to_answer, shared  # noqa: F401

from app import models

BACKEND = Path(__file__).resolve().parents[1]
REDIS_URL = os.environ.get("BROKER_TEST_REDIS_URL", "")
SMTP = os.environ.get("BROKER_TEST_SMTP", "")
MAILPIT = os.environ.get("BROKER_TEST_MAILPIT", "").rstrip("/")
# The shortest the application accepts: a task is killed 65 seconds after it started at
# most, and one lost with its worker is handed out again a minute later.
TIME_LIMIT = 5
REDELIVERED_AFTER = TIME_LIMIT + 60 + 60

pytestmark = pytest.mark.skipif(
    not (REDIS_URL and SMTP and MAILPIT) or sys.platform == "win32",
    reason="needs BROKER_TEST_REDIS_URL, BROKER_TEST_SMTP, BROKER_TEST_MAILPIT, not Windows",
)


def mailpit(path: str, method: str = "GET") -> dict:
    request = urllib.request.Request(f"{MAILPIT}{path}", method=method)
    with urllib.request.urlopen(request, timeout=10) as answer:
        body = answer.read()
    return json.loads(body) if body.strip().startswith(b"{") else {}


class Workers:
    """Celery workers on the broker under test, and the task given to them."""

    def __init__(self, engine: Engine, database: str, folder: Path) -> None:
        self.engine = engine
        self.folder = folder
        self.mark = folder / "died"
        self.started: list[subprocess.Popen[bytes]] = []
        self.env = {
            **os.environ,
            "PYTHONPATH": str(BACKEND),
            "DATABASE_URL": database,
            "REDIS_URL": REDIS_URL,
            "FERNET_KEY": KEY,
            "EXTRACTION_PROVIDER": "deterministic",
            "TASK_TIME_LIMIT_SECONDS": str(TIME_LIMIT),
            "TASK_REDELIVERY_SECONDS": "1",
            "WORKER_DEATH_MARK": str(self.mark),
        }

    def start(self, death: str) -> subprocess.Popen[bytes]:
        number = len(self.started) + 1
        log = (self.folder / f"worker-{number}.log").open("wb")
        worker = subprocess.Popen(
            [sys.executable, "-m", "celery", "-A", "tests.fakes.dying_celery", "worker"]
            + ["--concurrency", "1", "--loglevel", "INFO", "-n", f"death-{number}@%h"]
            + ["--without-gossip", "--without-mingle", "--without-heartbeat"],
            cwd=BACKEND,
            env={**self.env, "WORKER_DEATH": death},
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        self.started.append(worker)
        return worker

    def give(self, case_id: str, execution_id: str) -> None:
        """Publish the task as the application does, from a process of its own."""
        subprocess.run(
            [
                sys.executable,
                "-c",
                "import sys; from app.workers import run_pipeline; "
                "run_pipeline.apply_async(args=sys.argv[1:3], kwargs={'paced': True})",
            ]
            + [case_id, execution_id],
            cwd=BACKEND,
            env=self.env,
            check=True,
            timeout=60,
        )

    def logs(self) -> str:
        return "\n".join(
            f"--- {path.name}\n{path.read_text(encoding='utf-8', errors='replace')[-3000:]}"
            for path in sorted(self.folder.glob("worker-*.log"))
        )

    def stop(self) -> None:
        for worker in self.started:
            if worker.poll() is None:
                try:
                    os.killpg(worker.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                worker.wait(timeout=30)


@pytest.fixture
def workers(shared: tuple[Engine, str], tmp_path: Path) -> Iterator[Workers]:  # noqa: F811
    # Nothing left from another test: no task waiting, no e-mail received.
    redis.Redis.from_url(REDIS_URL).flushdb()
    mailpit("/api/v1/messages", "DELETE")
    found = Workers(*shared, tmp_path)
    yield found
    found.stop()
    redis.Redis.from_url(REDIS_URL).flushdb()


def status_of(engine: Engine, execution_id: str) -> str:
    with Session(engine) as db:
        return db.get(models.PipelineExecution, execution_id).status


def wait_for(done, seconds: int, workers: Workers, what: str) -> None:
    limit = time.monotonic() + seconds
    while time.monotonic() < limit:
        if done():
            return
        time.sleep(1)
    pytest.fail(f"{what}: not after {seconds} seconds\n{workers.logs()}")


def a_case_answered_through_the_mail_server(engine: Engine) -> tuple[str, str]:
    host, port = SMTP.rsplit(":", 1)
    with Session(engine, expire_on_commit=False) as db:
        case, execution = a_case_to_answer(db)
        mailbox = db.get(models.Mailbox, case.mailbox_id)
        mailbox.smtp_host, mailbox.smtp_port, mailbox.smtp_security = host, int(port), "plain"
        db.commit()
        return case.id, execution.id


def judge(engine: Engine, execution_id: str, case_id: str) -> None:
    """The case is finished, the step that died ran twice, one e-mail left and arrived."""
    with Session(engine) as db:
        assert db.get(models.Case, case_id).current_step == "completed"
        steps = db.scalars(
            select(models.PipelineStep).where(models.PipelineStep.execution_id == execution_id)
        ).all()
        assert {step.status for step in steps} <= {"completed", "skipped"}
        assert {step.name for step in steps if step.attempts > 1} == {"validation"}
        sent = db.scalars(
            select(models.EmailMessage).where(models.EmailMessage.direction == "outbound")
        ).all()
        assert [message.send_status for message in sent] == ["sent"]
    received = mailpit("/api/v1/messages")
    assert received["total"] == 1, [message["Subject"] for message in received["messages"]]
    assert received["messages"][0]["To"][0]["Address"] == "sender@example.com"


def test_the_process_running_the_task_is_killed_and_its_worker_gives_the_task_again(
    workers: Workers,
) -> None:
    engine = workers.engine
    case_id, execution_id = a_case_answered_through_the_mail_server(engine)
    worker = workers.start("process")
    workers.give(case_id, execution_id)

    wait_for(lambda: status_of(engine, execution_id) == "completed", 90, workers, "completed")

    assert workers.mark.read_text(encoding="utf-8") == "process"
    # The worker itself never stopped: it lost a process and took the task back.
    assert worker.poll() is None
    judge(engine, execution_id, case_id)


def test_the_whole_worker_is_killed_and_redis_hands_the_task_to_another(workers: Workers) -> None:
    engine = workers.engine
    case_id, execution_id = a_case_answered_through_the_mail_server(engine)
    first = workers.start("worker")
    workers.give(case_id, execution_id)

    wait_for(lambda: first.poll() is not None, 90, workers, "the first worker dead")
    assert first.returncode == -signal.SIGKILL
    assert workers.mark.read_text(encoding="utf-8") == "worker"
    # Nothing tidied up behind it, nothing sent, and nobody but the broker knows the
    # task was never finished.
    assert status_of(engine, execution_id) == "running"
    assert mailpit("/api/v1/messages")["total"] == 0

    died = time.monotonic()
    workers.start("never")
    wait_for(
        lambda: status_of(engine, execution_id) == "completed",
        REDELIVERED_AFTER + 120,
        workers,
        "completed by the second worker",
    )
    # Handed out by the broker once the delay was over, not by anything quicker.
    assert time.monotonic() - died >= REDELIVERED_AFTER - 30
    judge(engine, execution_id, case_id)
