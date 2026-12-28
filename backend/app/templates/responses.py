from pydantic import BaseModel

from ..schemas import TemplateVersion


class TemplatePage(BaseModel):
    items: list[TemplateVersion]
    page: int
    page_size: int
    total: int


class TemplateFieldOut(BaseModel):
    key: str
    label: str
    case_type: str


class TemplateDetailOut(BaseModel):
    template: TemplateVersion
    versions: list[TemplateVersion]
    available_fields: list[TemplateFieldOut]


class GeneratedDocumentQueuedOut(BaseModel):
    id: str
    filename: str
    status: str
    task_id: str
