"""Schema-constrained chat completions for the AI steps other than field extraction."""

import json
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from . import ai_config
from .database import settings


@dataclass(frozen=True)
class ChatResult:
    data: dict[str, Any]
    metrics: dict[str, Any] = field(default_factory=dict)


class StructuredChat(Protocol):
    """Answers one question with a JSON object that follows ``schema``."""

    def complete(self, system: str, user: str, schema: dict[str, Any]) -> ChatResult: ...


def _parse(content: Any) -> dict[str, Any]:
    data = json.loads(str(content))
    if not isinstance(data, dict):
        raise ValueError("La réponse du modèle n'est pas un objet JSON.")
    return data


class OllamaChat:
    """Local model: the schema is enforced while decoding, not merely requested."""

    def __init__(
        self,
        post: Callable[..., httpx.Response] = httpx.post,
        *,
        base_url: str | None = None,
        model: str | None = None,
    ) -> None:
        self.post = post
        self.base_url = (base_url or settings.ollama_base_url).rstrip("/")
        self.model = model or settings.ollama_model

    def complete(self, system: str, user: str, schema: dict[str, Any]) -> ChatResult:
        started = time.perf_counter()
        response = self.post(
            f"{self.base_url}/api/chat",
            json={
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "stream": False,
                "format": schema,
                "options": {"temperature": 0, "num_ctx": settings.ollama_context_tokens},
            },
            timeout=settings.ollama_timeout_seconds,
        )
        response.raise_for_status()
        body = response.json()
        tokens = int(body.get("prompt_eval_count") or 0) + int(body.get("eval_count") or 0)
        return ChatResult(
            _parse(body["message"]["content"]),
            {
                "provider": "ollama",
                "model": self.model,
                "tokens": tokens,
                "duration_ms": round((time.perf_counter() - started) * 1000),
            },
        )


class MistralChat:
    """Hosted model: JSON mode only, so the schema travels in the prompt."""

    def __init__(self, post: Callable[..., httpx.Response] = httpx.post) -> None:
        self.post = post

    def complete(self, system: str, user: str, schema: dict[str, Any]) -> ChatResult:
        started = time.perf_counter()
        contract = json.dumps(schema, ensure_ascii=False)
        response = self.post(
            "https://api.mistral.ai/v1/chat/completions",
            headers={"Authorization": f"Bearer {settings.mistral_api_key}"},
            json={
                "model": settings.mistral_model,
                "response_format": {"type": "json_object"},
                "temperature": 0,
                "messages": [
                    {
                        "role": "system",
                        "content": f"{system}\n\nRéponds par un objet JSON conforme à ce schéma : "
                        f"{contract}",
                    },
                    {"role": "user", "content": user},
                ],
            },
            timeout=60,
        )
        response.raise_for_status()
        body = response.json()
        usage = body.get("usage") or {}
        return ChatResult(
            _parse(body["choices"][0]["message"]["content"]),
            {
                "provider": "mistral",
                "model": settings.mistral_model,
                "tokens": int(usage.get("total_tokens") or 0),
                "duration_ms": round((time.perf_counter() - started) * 1000),
            },
        )


def chat_completion(
    post: Callable[..., httpx.Response],
    config: ai_config.AIConfig,
    messages: list[dict[str, str]],
    *,
    timeout: float = 60,
) -> dict[str, Any]:
    """One JSON-mode call to any service that speaks the OpenAI chat-completions format."""
    payload: dict[str, Any] = {
        "model": config.model,
        "messages": messages,
        "response_format": {"type": "json_object"},
        "temperature": 0,
    }
    headers = {"Authorization": f"Bearer {config.api_key}"} if config.api_key else {}
    url = f"{config.base_url.rstrip('/')}/chat/completions"
    response = post(url, headers=headers, json=payload, timeout=timeout)
    if getattr(response, "status_code", 200) == 400 and "temperature" in response.text:
        # Some models only accept their default temperature.
        del payload["temperature"]
        response = post(url, headers=headers, json=payload, timeout=timeout)
    response.raise_for_status()
    body = response.json()
    if not isinstance(body, dict) or not body.get("choices"):
        raise ValueError("Réponse du service d'IA invalide.")
    return body


class OpenAICompatibleChat:
    """Hosted model behind the OpenAI format: JSON mode, so the schema travels in the prompt."""

    def __init__(
        self, config: ai_config.AIConfig, post: Callable[..., httpx.Response] = httpx.post
    ) -> None:
        self.config = config
        self.post = post

    def complete(self, system: str, user: str, schema: dict[str, Any]) -> ChatResult:
        started = time.perf_counter()
        contract = json.dumps(schema, ensure_ascii=False)
        body = chat_completion(
            self.post,
            self.config,
            [
                {
                    "role": "system",
                    "content": f"{system}\n\nRéponds par un objet JSON conforme à ce schéma : "
                    f"{contract}",
                },
                {"role": "user", "content": user},
            ],
        )
        usage = body.get("usage") or {}
        return ChatResult(
            _parse(body["choices"][0]["message"]["content"]),
            {
                "provider": self.config.provider,
                "model": self.config.model,
                "tokens": int(usage.get("total_tokens") or 0),
                "duration_ms": round((time.perf_counter() - started) * 1000),
            },
        )


def structured_chat(config: ai_config.AIConfig | None = None) -> StructuredChat | None:
    """The configured model, or ``None`` when the step must fall back to its rules.

    Deterministic mode never reaches a model, key or not: tests and CI depend on it.
    """
    config = config or ai_config.active()
    if not config.usable:
        return None
    if config.kind == ai_config.OLLAMA_KIND:
        return OllamaChat(base_url=config.base_url, model=config.model)
    return OpenAICompatibleChat(config)


def compact(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(char for char in decomposed.casefold() if char.isalnum())


def is_quoted_from(quote: str, source: str, minimum: int = 12) -> bool:
    """True when ``quote`` really appears in ``source``, ignoring case, accents and spacing.

    A model that cannot point at the text it relied on is treated as having made it up.
    """
    needle = compact(quote)
    return len(needle) >= minimum and needle in compact(source)
