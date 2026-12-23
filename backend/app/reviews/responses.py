from datetime import datetime
from typing import Any

from pydantic import BaseModel

from ..schemas import ValidationResult


class FindingOut(ValidationResult):
    """The stored finding, where ``ValidationResult`` is the part the case screen shows."""

    case_id: str
    field_definition_id: str | None
    created_at: datetime
    updated_at: datetime


class ReviewListItemOut(BaseModel):
    id: str
    case_id: str
    case_reference: str
    case_title: str
    reason: str
    priority: str
    status: str
    assigned_to: str | None
    assigned_name: str | None
    locked_by: str | None
    due_at: datetime | None
    decision: str | None
    comment: str | None
    created_at: datetime
    evidence: list[FindingOut]
    can_decide: bool
    can_claim: bool


class ReviewPage(BaseModel):
    items: list[ReviewListItemOut]
    page: int
    page_size: int
    total: int


class ReviewRowOut(BaseModel):
    id: str
    case_id: str
    assigned_to: str | None
    assigned_at: datetime | None
    locked_by: str | None
    locked_at: datetime | None
    due_at: datetime | None
    status: str
    reason: str
    priority: str
    decision: str | None
    comment: str | None
    resolved_at: datetime | None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class ReviewCaseOut(BaseModel):
    id: str
    reference: str
    title: str
    status: str


class ReviewEventOut(BaseModel):
    id: str
    organization_id: str
    case_id: str | None
    user_id: str | None
    event_type: str
    entity_type: str
    entity_id: str
    message: str
    previous_value: dict[str, Any] | None
    new_value: dict[str, Any] | None
    # Named as the stored row is: this is what the route has always answered.
    metadata_: dict[str, Any]
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class ReviewDetailOut(BaseModel):
    review: ReviewRowOut
    case: ReviewCaseOut
    evidence: list[FindingOut]
    history: list[ReviewEventOut]
    can_decide: bool
    can_claim: bool


class ReviewLockOut(BaseModel):
    id: str
    status: str
    locked_by: str | None


class ReviewPriorityOut(BaseModel):
    id: str
    priority: str
    status: str


class ReviewResolvedOut(ReviewRowOut):
    sender_notified: bool
    already_announced: bool
    notice: str | None
