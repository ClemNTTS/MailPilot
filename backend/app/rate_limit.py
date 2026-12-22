import hashlib
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

from redis import Redis

logger = logging.getLogger("mailpilot.rate_limit")


class CounterStore(Protocol):
    def increment(
        self, key: str, window_seconds: int, *, renew: bool = False
    ) -> tuple[int, int]: ...

    def hold(self, key: str, seconds: int) -> None: ...

    def held(self, key: str) -> int: ...

    def forget(self, *keys: str) -> None: ...


class RedisCounterStore:
    SCRIPT = """
    local current = redis.call('INCR', KEYS[1])
    if current == 1 or ARGV[2] == '1' then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    local ttl = redis.call('TTL', KEYS[1])
    return {current, ttl}
    """

    def __init__(self, url: str) -> None:
        self.client = Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1)

    def increment(self, key: str, window_seconds: int, *, renew: bool = False) -> tuple[int, int]:
        # renew: the count lives ``window_seconds`` past its latest increment, not its first.
        result = self.client.eval(self.SCRIPT, 1, key, str(window_seconds), str(int(renew)))
        if not isinstance(result, (list, tuple)) or len(result) != 2:
            raise RuntimeError("Réponse Redis invalide pour le rate limiting")
        return int(result[0]), max(int(result[1]), 1)

    def hold(self, key: str, seconds: int) -> None:
        self.client.set(key, 1, ex=seconds)

    def held(self, key: str) -> int:
        return max(int(self.client.ttl(key)), 0)  # type: ignore[arg-type]

    def forget(self, *keys: str) -> None:
        self.client.delete(*keys)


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


class FailureDelay:
    """A wait that grows with each failure in a row, in place of a door closed for good.

    The first ``free`` failures cost nothing. The next one asks to wait ``first`` seconds,
    and each one after doubles that, up to ``longest``. Failures are forgotten ``memory``
    seconds after the last one, or at once on a success. Without its store nothing waits:
    a sign-in must not depend on Redis.
    """

    def __init__(
        self,
        store: Callable[[], CounterStore],
        scope: str,
        *,
        free: int,
        first: int,
        longest: int,
        memory: int,
        namespace: str = "mailpilot:delay",
    ) -> None:
        self.store = store
        self.scope = scope
        self.free = free
        self.first = first
        self.longest = longest
        self.memory = memory
        self.namespace = namespace

    def keys(self, identity: str) -> tuple[str, str]:
        digest = hashlib.sha256(identity.encode()).hexdigest()[:32]
        base = f"{self.namespace}:{self.scope}:{digest}"
        return f"{base}:failures", f"{base}:wait"

    def wait(self, identity: str) -> int:
        """Seconds left before another attempt is looked at; 0 when it may go ahead."""
        try:
            return self.store().held(self.keys(identity)[1])
        except Exception as exc:
            self.unavailable(exc)
            return 0

    def failed(self, identity: str) -> int:
        """Record a failure; return the wait it opens."""
        failures, waiting = self.keys(identity)
        try:
            count, _ = self.store().increment(failures, self.memory, renew=True)
            if count <= self.free:
                return 0
            seconds = min(self.first * 2 ** min(count - self.free - 1, 30), self.longest)
            self.store().hold(waiting, seconds)
            return seconds
        except Exception as exc:
            self.unavailable(exc)
            return 0

    def succeeded(self, identity: str) -> None:
        try:
            self.store().forget(*self.keys(identity))
        except Exception as exc:
            self.unavailable(exc)

    def unavailable(self, exc: Exception) -> None:
        logger.warning(
            "rate_limit_store_unavailable",
            extra={"scope": self.scope, "error_type": type(exc).__name__},
        )
