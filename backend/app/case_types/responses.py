from typing import Any

from pydantic import BaseModel


class ConfigurationOutcomeOut(BaseModel):
    key: str
    result: str
    message: str
    # Absent when the value is missing; a cross-check has evidence and nothing normalized.
    normalized: Any = None
    evidence: dict[str, Any] | None = None


class ConfigurationTestOut(BaseModel):
    valid_configuration: bool
    configuration_errors: list[str]
    outcomes: list[ConfigurationOutcomeOut]
    would_publish: bool


class DescriptionProposalOut(BaseModel):
    proposal: str
    engine: str
