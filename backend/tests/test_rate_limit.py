from app.rate_limit import FixedWindowRateLimiter


class MemoryCounter:
    def __init__(self) -> None:
        self.values: dict[str, int] = {}

    def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
        self.values[key] = self.values.get(key, 0) + 1
        return self.values[key], window_seconds


def test_fixed_window_rate_limit_blocks_after_limit() -> None:
    limiter = FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    assert limiter.check("user-1", "login", limit=2, window_seconds=60).allowed
    second = limiter.check("user-1", "login", limit=2, window_seconds=60)
    blocked = limiter.check("user-1", "login", limit=2, window_seconds=60)
    assert second.remaining == 0
    assert not blocked.allowed
    assert blocked.retry_after == 60


def test_rate_limit_isolated_by_identity_and_scope() -> None:
    limiter = FixedWindowRateLimiter(MemoryCounter(), clock=lambda: 1_000)
    limiter.check("user-1", "login", limit=1, window_seconds=60)
    assert limiter.check("user-2", "login", limit=1, window_seconds=60).allowed
    assert limiter.check("user-1", "refresh", limit=1, window_seconds=60).allowed


def test_rate_limit_fails_open_when_store_is_unavailable() -> None:
    class BrokenCounter:
        def increment(self, key: str, window_seconds: int) -> tuple[int, int]:
            raise ConnectionError("Redis unavailable")

    result = FixedWindowRateLimiter(BrokenCounter()).check(
        "user-1",
        "login",
        limit=5,
        window_seconds=60,
    )
    assert result.allowed
    assert result.remaining == 5
