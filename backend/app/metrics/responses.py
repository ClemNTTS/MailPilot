"""What the dashboard receives."""

from datetime import datetime

from pydantic import BaseModel


class DailyActivityOut(BaseModel):
    date: str  # ISO day
    received: int
    settled: int


class PipelineFiguresOut(BaseModel):
    executions: int
    failed_executions: int
    steps: int
    failed_steps: int
    error_rate: float
    average_latency_ms: float
    extraction_success_rate: float


class AICostOut(BaseModel):
    tokens: int
    estimated_cost: float
    cost_known: bool
    cost_by_type: dict[str, float]  # by case type name


class FileFiguresOut(BaseModel):
    count: int
    bytes: int
    quarantined: int


class ReviewFiguresOut(BaseModel):
    total: int
    open: int
    waiting: int


class MailboxSyncFiguresOut(BaseModel):
    id: str
    name: str
    status: str
    send_only: bool
    last_sync_at: datetime | None
    last_uid_processed: int | None
    last_sync_duration_ms: float | None
    last_sync_message_count: int


class MetricsOut(BaseModel):
    activity: list[DailyActivityOut]
    by_status: dict[str, int]
    total: int
    human_review_rate: float
    pipeline: PipelineFiguresOut
    ai: AICostOut | None  # None for who does not manage the settings
    files: FileFiguresOut
    reviews: ReviewFiguresOut
    mailboxes: list[MailboxSyncFiguresOut]
