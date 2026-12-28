"""The application of a Celery worker that dies: not collected with the suite.

    celery -A tests.fakes.dying_celery worker --concurrency 1

It is the real application, on its real broker, with the real task; the answer leaves by
SMTP for real. Only the steps before the answer are emptied, as in ``dying_worker.py``:
their order and their record are the subject, not what they compute.

``WORKER_DEATH`` says who dies at the step « validation », the first time it is reached
(``WORKER_DEATH_MARK`` is the file that remembers it happened):

- ``process``: the process that runs the task is killed; its worker stays;
- ``worker``: the whole worker is killed, the process that holds the broker included.
"""

import os
import signal
from pathlib import Path

from app import pipeline
from app.workers import celery_app  # noqa: F401  what « celery -A » looks for

DEATH = os.environ.get("WORKER_DEATH", "never")
MARK = Path(os.environ["WORKER_DEATH_MARK"])


def step(name: str):
    def done(db: object, case: object, context: dict) -> dict:
        if name == "validation" and DEATH != "never" and not MARK.exists():
            MARK.write_text(DEATH, encoding="utf-8")
            if DEATH == "worker":
                os.kill(os.getppid(), signal.SIGKILL)
            # No handler, no rollback, no acknowledgement: what a kill leaves.
            os.kill(os.getpid(), signal.SIGKILL)
        return {}

    return done


for name in pipeline.PIPELINE_STEPS:
    if name != "automatic_response":
        pipeline.STAGE_HANDLERS[name] = step(name)
