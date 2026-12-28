"""What happens to background work when the worker dies or a task never ends."""

from datetime import timedelta

from app import workers
from app.database import Settings, settings
from app.setup import router as setup

# Replaying them costs nothing: each one finds what it already did and goes on.
# The treatment of a case too: its steps are recorded and its answer is written down
# before it leaves (tests/test_worker_death.py kills a worker to see it).
REPLAYED = {"load_demonstration", "sync_one_mailbox", "index_procedure", "run_pipeline"}
# Each of them can send an e-mail or call somebody else's system, with nothing to tell
# them it was done: once at most.
ONCE_AT_MOST = {
    "request_missing_information",
    "send_portal_invitation",
    "send_portal_confirmation",
    "deliver_integration_event",
    "generate_document",
}


def task(name: str):
    return workers.celery_app.tasks[f"app.workers.{name}"]


def test_a_task_lost_with_its_worker_is_given_back_when_replaying_it_is_harmless() -> None:
    for name in REPLAYED:
        assert task(name).acks_late, name
        assert task(name).reject_on_worker_lost, name


def test_a_task_that_writes_to_somebody_is_never_replayed() -> None:
    assert not workers.celery_app.conf.task_acks_late
    for name in ONCE_AT_MOST:
        assert not task(name).acks_late, name


def test_no_task_runs_forever() -> None:
    conf = workers.celery_app.conf
    assert conf.task_soft_time_limit == settings.task_time_limit_seconds
    # The task is told first and has a minute to say why it stopped.
    assert conf.task_time_limit == settings.task_time_limit_seconds + 60
    # Downloading a local model takes longer than anything else, and says so itself.
    assert task("pull_local_model").soft_time_limit > conf.task_soft_time_limit


def test_a_lost_task_comes_back_after_the_longest_one_could_have_ended() -> None:
    conf = workers.celery_app.conf
    wait = conf.broker_transport_options["visibility_timeout"]
    assert wait == settings.task_redelivery_seconds
    # Sooner, a task still running would be started a second time.
    assert wait > conf.task_time_limit
    assert conf.worker_prefetch_multiplier == 1


def test_the_examples_are_not_called_interrupted_before_they_could_be_taken_again() -> None:
    assert setup.DEMO_STALE_AFTER > timedelta(seconds=settings.task_redelivery_seconds)


def test_a_task_still_running_is_never_handed_out_again() -> None:
    # A redelivery set shorter than a task may last would start a second copy of a
    # treatment still alive, which would call it interrupted and its e-mail lost.
    killed_after = settings.task_time_limit_seconds + 60
    conf = workers.celery_app.conf
    assert conf.task_time_limit == killed_after
    assert conf.broker_transport_options["visibility_timeout"] > killed_after


def test_a_redelivery_set_too_short_is_raised_above_the_limit_of_a_task() -> None:
    short = Settings(task_time_limit_seconds=1800, task_redelivery_seconds=600)
    assert short.task_redelivery_after_seconds == 1800 + 60 + 60
    equal = Settings(task_time_limit_seconds=1800, task_redelivery_seconds=1860)
    assert equal.task_redelivery_after_seconds == 1920
    # What was asked is kept when it holds: nothing changes for a default installation.
    assert Settings().task_redelivery_after_seconds == 3600
    assert Settings(task_redelivery_seconds=7200).task_redelivery_after_seconds == 7200
