from typing import Literal

from pydantic import BaseModel


class EmailIngestedOut(BaseModel):
    case_id: str
    reference: str
    missing_fields: list[str]


class EmailImportedOut(BaseModel):
    status: Literal["queued", "duplicate"]
    case_id: str
    reference: str
    # Only a new message starts a run: a duplicate answers without these two.
    task_id: str | None = None
    execution_id: str | None = None
