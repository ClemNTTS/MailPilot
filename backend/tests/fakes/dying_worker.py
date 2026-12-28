"""A worker process for the tests of a worker that dies: not collected with the suite.

It runs the real task on the database of ``DATABASE_URL``. Messages "sent" are appended
to a file instead of leaving. On request it dies the way a killed worker does: at once,
with no handler, no rollback and no acknowledgement.

    python tests/fakes/dying_worker.py <case> <execution> <outbox> never|in_a_step|after_the_send
"""

import os
import sys
from pathlib import Path

from app import mail, pipeline
from app.workers import run_pipeline

case_id, execution_id, outbox, death = sys.argv[1:5]
KILLED = 137


class Outbox:
    def __enter__(self) -> "Outbox":
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def send_message(self, message: object) -> None:
        with Path(outbox).open("a", encoding="utf-8") as file:
            file.write(f"{message['Message-ID']}\n")  # type: ignore[index]
        if death == "after_the_send":
            os._exit(KILLED)


def step(name: str):
    def done(db: object, case: object, context: dict) -> dict:
        if death == "in_a_step" and name == "validation":
            os._exit(KILLED)
        return {}

    return done


mail._smtp_login = lambda *_: Outbox()  # type: ignore[assignment]
# The steps before the answer are not the subject: only their order and their record are.
for name in pipeline.PIPELINE_STEPS:
    if name != "automatic_response":
        pipeline.STAGE_HANDLERS[name] = step(name)

print(run_pipeline.run(case_id, execution_id, paced=True)["status"])
