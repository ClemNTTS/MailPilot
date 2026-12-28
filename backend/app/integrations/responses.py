from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel

from ..answer_shapes import DeliveryBodyOut, ExportLineOut, MappingTargetOut


class MappingOut(BaseModel):
    id: str
    family_id: str
    previous_version_id: str | None
    name: str
    target_system: str
    case_type_id: str | None
    field_mapping: dict[str, str]
    version: int
    status: str
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ConnectorTemplateOut(BaseModel):
    """The template a "document" connector sends; mostly empty when it is gone."""

    id: str | None
    name: str | None
    version: int | None
    file_type: str | None
    available: bool
    problem: str | None


class ConnectorCaseTypeOut(BaseModel):
    family: str
    name: str | None


class ConnectorOut(BaseModel):
    """Never the secret, only whether one is set."""

    id: str
    name: str
    connector_type: str
    endpoint_url: str
    event_types: list[str]
    mapping_id: str | None
    status: str
    payload_kind: Literal["case", "document"]
    template: ConnectorTemplateOut | None
    case_type: ConnectorCaseTypeOut | None
    has_secret: bool
    last_delivery_at: datetime | None
    last_delivery_error: str | None
    created_at: datetime
    updated_at: datetime


class OptionTemplateOut(BaseModel):
    id: str
    name: str
    version: int
    file_type: str


class OptionCaseTypeOut(BaseModel):
    id: str
    family: str
    name: str


class ConnectorOptionsOut(BaseModel):
    templates: list[OptionTemplateOut]
    case_types: list[OptionCaseTypeOut]
    max_document_bytes: int


class DeliveryResultOut(BaseModel):
    id: str
    status: str
    response_status: int | None
    response_excerpt: str | None
    error: str | None


class DeliveryOut(DeliveryResultOut):
    event_type: str
    case_id: str | None
    case_reference: str | None
    attempt_count: int
    document_filename: str | None
    is_test: bool
    can_retry: bool
    created_at: datetime
    delivered_at: datetime | None


class ConnectorExampleOut(BaseModel):
    headers: dict[str, str]
    # The delivery body as the receiver gets it: its values follow the organization's fields.
    body: DeliveryBodyOut
    signed: bool
    max_document_bytes: int


class CaseExportOut(BaseModel):
    """The JSON form of the export; CSV and XLSX are answered as files."""

    schema_version: str
    # One row per case: fixed columns, then one column per field of the organization.
    items: list[ExportLineOut]
    total: int


class PayloadCaseOut(BaseModel):
    id: str
    reference: str
    title: str
    status: str
    risk_level: str
    completeness_score: float
    received_at: str


class PayloadSourceOut(BaseModel):
    type: str
    email_id: str | None
    attachment_id: str | None
    page: int | None
    excerpt: str | None


class PayloadValueOut(BaseModel):
    value: str | None
    # Stored JSON, whose form depends on the type of the field.
    normalized_value: Any
    status: str
    confidence: float
    source: PayloadSourceOut


class PayloadMappingOut(BaseModel):
    id: str
    name: str
    version: int
    target_system: str


class CasePayloadOut(BaseModel):
    """``mapping`` and ``target`` are only there when a mapping was asked for."""

    schema_version: str
    exported_at: str
    case: PayloadCaseOut
    values: dict[str, PayloadValueOut]
    mapping: PayloadMappingOut | None = None
    # Nested as the mapping's target paths say.
    target: MappingTargetOut | None = None
