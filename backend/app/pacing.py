"""Space out the analysis of cases so a hosted AI engine is not pushed past its quota.

A burst of e-mails used to start every analysis at once: the engine refused part of them,
and they came back minutes later. Each organization now gets one start every
``60 / limit`` seconds. A case that has to wait is put back in the queue for the exact
moment of its turn, so no worker sleeps.
"""

import logging
import time
from collections.abc import Callable
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ai_config, models

logger = logging.getLogger("mailpilot.pacing")

DEFAULT_PER_MINUTE = 5
# Beyond this, no turn is booked: the case asks again later. A task parked for longer
# than the broker's visibility timeout would be delivered twice.
HORIZON_SECONDS = 600.0

# Books the next free turn and returns how long to wait for it, or -1 beyond the horizon.
SCRIPT = """
local now = tonumber(ARGV[1])
local gap = tonumber(ARGV[2])
local horizon = tonumber(ARGV[3])
local free = tonumber(redis.call('GET', KEYS[1]) or '0')
local start = math.max(now, free)
if start - now >= horizon then return '-1' end
redis.call('SET', KEYS[1], tostring(start + gap), 'EX', math.ceil(horizon + gap + 60))
return tostring(start - now)
"""


def limit_for(db: Session, organization_id: str) -> int:
    """Cases per minute for this organization; 0 means no pacing."""
    # Only a hosted engine has a quota to protect: rules and a local model do not.
    if ai_config.for_organization(db, organization_id).kind != ai_config.OPENAI_KIND:
        return 0
    row = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == organization_id
        )
    )
    return max(int(row.ai_max_cases_per_minute), 0) if row else DEFAULT_PER_MINUTE


def reserve(client: Any, organization_id: str, per_minute: int, now: float) -> float:
    """Seconds until this organization's next free turn, which is now taken.

    When the queue already runs past the horizon nothing is taken and the horizon is
    returned: the caller comes back then and asks again."""
    answer = client.eval(
        SCRIPT,
        1,
        f"mailpilot:pace:{organization_id}",
        repr(now),
        repr(60.0 / per_minute),
        repr(HORIZON_SECONDS),
    )
    wait = float(answer.decode() if isinstance(answer, bytes) else answer)
    return HORIZON_SECONDS if wait < 0 else wait


def booked(wait: float) -> bool:
    """Whether ``reserve`` took a turn, or only told the caller to ask again."""
    return wait < HORIZON_SECONDS


def wait_for_turn(
    db: Session,
    organization_id: str,
    *,
    client: Any | None = None,
    clock: Callable[[], float] = time.time,
) -> float:
    """How long the analysis of a case must wait; 0 when it can start now."""
    per_minute = limit_for(db, organization_id)
    if per_minute <= 0:
        return 0.0
    try:
        if client is None:
            from redis import Redis

            from .database import settings

            client = Redis.from_url(settings.redis_url, socket_timeout=1, socket_connect_timeout=1)
        return reserve(client, organization_id, per_minute, clock())
    except Exception:
        # Pacing is a courtesy to the engine: without Redis the case is analysed at once.
        logger.warning("Pacing unavailable, analysis starts without it", exc_info=True)
        return 0.0
