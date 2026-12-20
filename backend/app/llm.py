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
    text = str(content).strip()
    try:
        data = json.loads(text)
    except ValueError:
        # Without a JSON mode a model may wrap its object in a code fence or a sentence.
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            raise
        data = json.loads(text[start : end + 1])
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


# A service that answers "too many requests" or "overloaded" is asked again after the delay
# it names. The evaluation scripts raise these limits; the application keeps them short.
BUSY_STATUSES = {429, 503, 529}
busy_retries = 2
busy_max_wait = 20.0


# What may clear up by itself: a quota, an overloaded or restarting service, a network cut.
PASSING_STATUSES = BUSY_STATUSES | {500, 502, 504}


def passing_failure(error: BaseException | None) -> bool:
    """Whether trying again later can succeed, as opposed to a wrong key or request."""
    seen = 0
    while error is not None and seen < 5:
        if isinstance(error, httpx.HTTPStatusError):
            return error.response.status_code in PASSING_STATUSES
        if isinstance(error, httpx.TransportError):
            return True
        error, seen = error.__cause__ or error.__context__, seen + 1
    return False


def _busy_wait(response: httpx.Response, attempt: int) -> float:
    try:
        named = float(response.headers.get("retry-after", ""))
    except (AttributeError, TypeError, ValueError):
        named = 0.0
    return min(busy_max_wait, named or 2.0 * 2**attempt)


def chat_completion(
    post: Callable[..., httpx.Response],
    config: ai_config.AIConfig,
    messages: list[dict[str, str]],
    *,
    timeout: float = 60,
    sleep: Callable[[float], None] = time.sleep,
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
    # Services differ on two options: some models only accept their default temperature,
    # and Anthropic's compatibility layer refuses the plain JSON mode. Drop whichever one
    # the service names and ask again; the schema already travels in the prompt.
    for _ in range(2):
        if getattr(response, "status_code", 200) != 400:
            break
        refusal = response.text
        if "temperature" in payload and "temperature" in refusal:
            del payload["temperature"]
        elif "response_format" in payload and (
            "response_format" in refusal or "json_object" in refusal
        ):
            del payload["response_format"]
        else:
            break
        response = post(url, headers=headers, json=payload, timeout=timeout)
    for attempt in range(busy_retries):
        if getattr(response, "status_code", 200) not in BUSY_STATUSES:
            break
        sleep(_busy_wait(response, attempt))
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
