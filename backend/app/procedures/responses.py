from datetime import datetime

from pydantic import BaseModel


class ProcedureOut(BaseModel):
    id: str
    name: str
    description: str
    filename: str
    mime_type: str | None
    version: int
    status: str
    security_status: str
    security_detail: str | None
    created_at: datetime
    updated_at: datetime
    model_config = {"from_attributes": True}


class ProcedurePage(BaseModel):
    items: list[ProcedureOut]
    page: int
    page_size: int
    total: int


class ProcedureQueuedOut(BaseModel):
    id: str
    name: str
    filename: str
    version: int
    status: str
    task_id: str


class ProcedureReindexOut(BaseModel):
    id: str
    status: str
    task_id: str


class ProcedureChunkOut(BaseModel):
    id: str
    content: str
    page: int | None
    section: str | None
    chunk_index: int
    embedding_model: str | None


class ProcedureDetailOut(BaseModel):
    document: ProcedureOut
    versions: list[ProcedureOut]
    chunks: list[ProcedureChunkOut]


class ProcedureSearchHitOut(BaseModel):
    chunk_id: str
    procedure_id: str
    excerpt: str
    page: int | None
    score: float


class ProcedureSearchOut(BaseModel):
    answer: str
    citations: list[ProcedureSearchHitOut]
    embedding_model: str
