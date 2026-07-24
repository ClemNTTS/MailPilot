import hashlib
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

from redis import Redis

logger = logging.getLogger("mailpilot.rate_limit")


class CounterStore(Protocol):
    def increment(self, key: str, window_seconds: int) -> tuple[int, int]: ...


class RedisCounterStore:
    SCRIPT = """
    local current = redis.call('INCR', KEYS[1])
    if current == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    local ttl = redis.call('TTL', KEYS[1])
    return {current, ttl}
    """

    def __init__(self, url: str) -> None:
        self.client = Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1)

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        result = self.client.eval(self.SCRIPT, 1, key, str(window_seconds))
        if not isinstance(result, (list, tuple)) or len(result) != 2:
            raise RuntimeError("Réponse Redis invalide pour le rate limiting")
        return int(result[0]), max(int(result[1]), 1)


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    limit: int
    remaining: int
    retry_after: int


class FixedWindowRateLimiter:
    def __init__(
        self,
        store: CounterStore,
        *,
        namespace: str = "mailpilot:rate",
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.store = store
        self.namespace = namespace
        self.clock = clock

    def check(
        self,
        identity: str,
        scope: str,
        *,
        limit: int,
        window_seconds: int,
    ) -> RateLimitResult:
        bucket = int(self.clock()) // window_seconds
        digest = hashlib.sha256(identity.encode()).hexdigest()[:32]
        key = f"{self.namespace}:{scope}:{digest}:{bucket}"
        try:
            current, ttl = self.store.increment(key, window_seconds)
        except Exception as exc:
            logger.warning(
                "rate_limit_store_unavailable",
                extra={"scope": scope, "error_type": type(exc).__name__},
            )
            return RateLimitResult(True, limit, limit, 0)
        return RateLimitResult(
            allowed=current <= limit,
            limit=limit,
            remaining=max(limit - current, 0),
            retry_after=ttl if current > limit else 0,
        )
