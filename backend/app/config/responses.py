"""What the settings screens receive."""

from typing import Any

from pydantic import BaseModel

from .. import schemas


class SettingsOut(BaseModel):
    settings: schemas.OrganizationSettingsOut
    mistral_configured: bool


class AICurrentOut(BaseModel):
    provider: str
    base_url: str
    model: str
    label: str
    usable: bool
    ready: bool
    source: str  # organization or environment
    has_api_key: bool
    embedding_model: str
    locked_by_environment: bool
    stored_provider: str | None


class AIProviderOut(BaseModel):
    id: str
    label: str
    local: bool
    needs_key: bool
    custom_url: bool
    base_url: str


class LocalSuggestionOut(BaseModel):
    name: str
    size_gb: float
    note: str


class ModelPullOut(BaseModel):
    model: str
    status: str  # running, done or failed
    detail: str
    at: str


class AISettingsOut(BaseModel):
    current: AICurrentOut
    providers: list[AIProviderOut]
    local_suggestions: list[LocalSuggestionOut]
    pull: ModelPullOut | None


class AISettingsSavedOut(BaseModel):
    current: AICurrentOut
    procedures_reindexed: int


class AIModelOut(BaseModel):
    id: str
    size_gb: float | None = None  # local engines only


class AIModelsOut(BaseModel):
    models: list[AIModelOut]


class AICheckOut(BaseModel):
    ok: bool
    # Whatever the model put there: the reply of an engine under test is not checked
    # against the schema it was asked for, and a wrong one must still reach the screen.
    answer: Any
    understood: bool
    duration_ms: int | float | None


class ModelPullRequestedOut(BaseModel):
    pull: ModelPullOut | None  # None when the status store cannot be read
