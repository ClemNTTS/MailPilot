from datetime import datetime
from typing import Any

from fastapi import Response
from pydantic import BaseModel

from ..schemas import ExtractedValue


class CsvResponse(Response):
    media_type = "text/csv"


class CaseRowOut(BaseModel):
    id: str
    organization_id: str
    case_type_id: str
    mailbox_id: str | None
    external_reference: str
    title: str
    sender_email: str
    sender_name: str | None
    email_thread_identifier: str | None
    status: str
    completeness_score: float
    risk_level: str
    current_step: str | None
    completed_at: datetime | None
    auto_reply_count: int
    last_auto_reply_at: datetime | None
    received_at: datetime
    created_at: datetime
    updated_at: datetime
    retry_scheduled: bool


class CaseListOut(BaseModel):
    items: list[CaseRowOut]
    page: int
    page_size: int
    total: int
    finished_hidden: int


class SavedViewOut(BaseModel):
    id: str
    organization_id: str
    user_id: str
    name: str
    filters: dict[str, Any]
    sort_by: str
    sort_direction: str
    is_shared: bool
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class SavedViewListOut(BaseModel):
    items: list[SavedViewOut]
    page: int
    page_size: int
    total: int


class ExtractedValueOut(ExtractedValue):
    """The stored row, where ``ExtractedValue`` is the part the case screen shows."""

    case_id: str
    field_definition_id: str
    created_at: datetime
    updated_at: datetime


class CaseAttachmentOut(BaseModel):
    id: str
    filename: str
    mime_type: str
    size: int
    status: str
    download_url: str


class AttachmentTextOut(BaseModel):
    id: str
    filename: str
    pages: list[str]


class PipelineQueuedOut(BaseModel):
    task_id: str
    execution_id: str
    status: str
    steps: list[str]


class InformationRequestQueuedOut(BaseModel):
    task_id: str
    status: str
    fields: list[str]


class CaseDecisionOut(BaseModel):
    id: str
    reference: str
    status: str
    reviews_resolved: int
    sender_notified: bool
    already_announced: bool
