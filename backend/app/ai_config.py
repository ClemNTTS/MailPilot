"""Which AI engine an organization uses.

An administrator picks the engine in the application; the choice is stored with the
organization. Without a choice, the deployment's environment variables apply, which keeps
existing installations and the test suite unchanged.

Any hosted service that speaks the OpenAI chat-completions format is supported through
one client; the local engine keeps its native Ollama client, whose schema-constrained
decoding the evaluations were measured with.

This module must not import the model clients: they import it.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import settings

OPENAI_KIND = "openai"
OLLAMA_KIND = "ollama"


@dataclass(frozen=True)
class ProviderInfo:
    label: str
    kind: str
    base_url: str
    needs_key: bool = True
    custom_url: bool = False


def providers() -> dict[str, ProviderInfo]:
    return {
        "openai": ProviderInfo("OpenAI", OPENAI_KIND, "https://api.openai.com/v1"),
        "mistral": ProviderInfo("Mistral", OPENAI_KIND, "https://api.mistral.ai/v1"),
        "anthropic": ProviderInfo(
            "Anthropic (Claude)", OPENAI_KIND, "https://api.anthropic.com/v1"
        ),
        "gemini": ProviderInfo(
            "Google Gemini",
            OPENAI_KIND,
            "https://generativelanguage.googleapis.com/v1beta/openai",
        ),
        "openrouter": ProviderInfo("OpenRouter", OPENAI_KIND, "https://openrouter.ai/api/v1"),
        "custom": ProviderInfo(
            "Autre service compatible OpenAI", OPENAI_KIND, "", needs_key=False, custom_url=True
        ),
        "ollama": ProviderInfo(
            "Modèle local (Ollama)",
            OLLAMA_KIND,
            settings.ollama_base_url,
            needs_key=False,
            custom_url=True,
        ),
    }


@dataclass(frozen=True)
class AIConfig:
    provider: str  # a key of providers(), "deterministic" or "none"
    kind: str  # OPENAI_KIND, OLLAMA_KIND, "deterministic" or "none"
    base_url: str = ""
    model: str = ""
    api_key: str = field(default="", repr=False)
    source: str = "environment"  # or "organization"

    @property
    def usable(self) -> bool:
        return self.kind in {OPENAI_KIND, OLLAMA_KIND} and bool(self.model)

    @property
    def label(self) -> str:
        if self.kind == "deterministic":
            return "Règles sans IA"
        if not self.usable:
            return "Aucun moteur d’IA"
        known = providers().get(self.provider)
        return f"{known.label if known else self.provider} ({self.model})"


def from_environment() -> AIConfig:
    choice = settings.extraction_provider
    if choice == "deterministic":
        return AIConfig("deterministic", "deterministic")
    if choice == "ollama":
        return AIConfig("ollama", OLLAMA_KIND, settings.ollama_base_url, settings.ollama_model)
    if choice in {"auto", "mistral"} and settings.mistral_api_key:
        return AIConfig(
            "mistral",
            OPENAI_KIND,
            "https://api.mistral.ai/v1",
            settings.mistral_model,
            settings.mistral_api_key,
        )
    return AIConfig("none", "none")


def stored(db: Session, organization_id: str) -> Any:
    from . import models

    return db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == organization_id
        )
    )


def decrypt_key(row: Any) -> str:
    if not row or not row.ai_api_key_encrypted:
        return ""
    from .security import cipher

    return cipher().decrypt(row.ai_api_key_encrypted.encode()).decode()


def for_organization(db: Session, organization_id: str) -> AIConfig:
    """The organization's own choice, else the environment.

    ``EXTRACTION_PROVIDER=deterministic`` always wins: it is how tests, CI and an operator
    guarantee that no content reaches a model.
    """
    fallback = from_environment()
    if fallback.kind == "deterministic":
        return fallback
    row = stored(db, organization_id)
    known = providers().get(row.ai_provider) if row and row.ai_provider else None
    if not row or not known:
        return fallback
    return AIConfig(
        row.ai_provider,
        known.kind,
        (row.ai_base_url or known.base_url).rstrip("/"),
        row.ai_model or "",
        decrypt_key(row),
        "organization",
    )


def for_case(db: Session, case: Any) -> AIConfig:
    """The organization's engine, or the fixed rules for an example when it has none.

    The rules were written for the six example e-mails: they apply to what arrives in the
    inbox the application marked as the examples', whatever it is called, and to nothing
    else. A real mailbox without an engine stays unread.
    """
    from . import models

    config = for_organization(db, case.organization_id)
    if config.usable or config.kind == "deterministic" or not case.mailbox_id:
        return config
    example = db.scalar(
        select(models.Mailbox.is_example).where(models.Mailbox.id == case.mailbox_id)
    )
    return AIConfig("deterministic", "deterministic") if example else config


_ACTIVE: ContextVar[AIConfig | None] = ContextVar("mailpilot_ai_config", default=None)


def active() -> AIConfig:
    """The engine of the organization being served, else the environment's."""
    return _ACTIVE.get() or from_environment()


@contextmanager
def use(config: AIConfig) -> Iterator[AIConfig]:
    token = _ACTIVE.set(config)
    try:
        yield config
    finally:
        _ACTIVE.reset(token)
