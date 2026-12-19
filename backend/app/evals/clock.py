"""Time a model call without the pauses a run adds to stay under a provider's quota."""

from __future__ import annotations

import time

_paused = 0.0


def pause(seconds: float) -> None:
    """Sleep, and remember it so the pause is not billed to the model's latency."""
    global _paused
    _paused += seconds
    time.sleep(seconds)


def now() -> float:
    """A stopwatch that stands still during the pauses."""
    return time.perf_counter() - _paused
