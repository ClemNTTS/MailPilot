from datetime import date, datetime

from app.metrics.router import daily_activity


def test_daily_activity_fills_gaps_and_ignores_older_cases() -> None:
    cases = [
        (datetime(2026, 12, 17, 9, 0), "complete"),
        (datetime(2026, 12, 17, 15, 0), "human_review"),
        (datetime(2026, 12, 15, 8, 0), "approved"),
        (datetime(2026, 11, 1, 8, 0), "complete"),
    ]
    activity = daily_activity(cases, date(2026, 12, 17), days=3)
    assert activity == [
        {"date": "2026-12-15", "received": 1, "settled": 1},
        {"date": "2026-12-16", "received": 0, "settled": 0},
        {"date": "2026-12-17", "received": 2, "settled": 1},
    ]
