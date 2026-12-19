"""Discovery and checks behind the AI engine settings screen."""

import json
from collections.abc import Callable
from typing import Any
from urllib.parse import urlparse

import httpx

from .. import ai_config
from ..database import settings
from ..llm import OllamaChat, OpenAICompatibleChat, StructuredChat

# Model families a chat-completions listing returns but that cannot extract text.
NOT_CHAT = (
    "embed",
    "whisper",
    "tts",
    "dall-e",
    "moderation",
    "image",
    "audio",
    "realtime",
    "transcribe",
    "ocr",
    "rerank",
    "guard",
)

# Starting points for a local engine. Sizes are download sizes as published by Ollama and
# only indicative; qwen2.5:7b is the only one the evaluations were run with.
LOCAL_SUGGESTIONS = [
    {"name": "qwen2.5:3b", "size_gb": 1.9, "note": "Machine modeste ; mesuré insuffisant (F1 65 %)"},
    {"name": "qwen2.5:7b", "size_gb": 4.7, "note": "Modèle mesuré dans les évaluations"},
    {"name": "llama3.1:8b", "size_gb": 4.9, "note": "Qualité non mesurée"},
    {"name": "mistral-nemo:12b", "size_gb": 7.1, "note": "Qualité non mesurée"},
    {"name": "qwen2.5:14b", "size_gb": 9.0, "note": "Carte de 12 Go ou plus ; non mesuré"},
]


class AIServiceError(Exception):
    """A provider answered with something the administrator can act on."""


def validate_base_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise AIServiceError("L’adresse du service doit commencer par http:// ou https://.")
    return value.strip().rstrip("/")


def _explain(error: Exception) -> str:
    if isinstance(error, httpx.HTTPStatusError):
        status = error.response.status_code
        if status in {401, 403}:
            return "Le service a refusé la clé d’API."
        if status == 404:
            return "Adresse ou modèle introuvable sur ce service."
        if status == 402:
            return "Le compte n’a pas de crédit disponible chez ce fournisseur."
        if status == 429:
            return "Le service limite actuellement les requêtes."
        return f"Le service a répondu par une erreur {status}."
    if isinstance(error, httpx.TimeoutException):
        return "Le service n’a pas répondu à temps."
    if isinstance(error, httpx.HTTPError):
        return "Le service est injoignable à cette adresse."
    return "La réponse du service est inexploitable."


def list_models(
    config: ai_config.AIConfig, get: Callable[..., httpx.Response] = httpx.get
) -> list[dict[str, Any]]:
    """Models the configured service offers right now, newest listing each time."""
    try:
        if config.kind == ai_config.OLLAMA_KIND:
            response = get(f"{config.base_url}/api/tags", timeout=10)
            response.raise_for_status()
            return sorted(
                (
                    {"id": item["name"], "size_gb": round(item.get("size", 0) / 1e9, 1)}
                    for item in response.json().get("models", [])
                ),
                key=lambda item: item["id"],
            )
        headers = {"Authorization": f"Bearer {config.api_key}"} if config.api_key else {}
        if config.provider == "anthropic":
            # Anthropic documents its OpenAI format for chat only; listing is its own API.
            headers = {"x-api-key": config.api_key, "anthropic-version": "2023-06-01"}
        response = get(f"{config.base_url}/models", headers=headers, timeout=15)
        response.raise_for_status()
        body = response.json()
        items = body.get("data", body) if isinstance(body, dict) else body
        names = {str(item["id"]) for item in items if isinstance(item, dict) and item.get("id")}
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
        raise AIServiceError(_explain(error)) from error
    return [
        {"id": name}
        for name in sorted(names)
        if not any(marker in name.casefold() for marker in NOT_CHAT)
    ]


def chat_for(config: ai_config.AIConfig) -> StructuredChat:
    if config.kind == ai_config.OLLAMA_KIND:
        return OllamaChat(base_url=config.base_url, model=config.model)
    return OpenAICompatibleChat(config)


def check(config: ai_config.AIConfig, chat: StructuredChat | None = None) -> dict[str, Any]:
    """One tiny structured call: proves the key, the model and the JSON output together."""
    schema = {
        "type": "object",
        "properties": {"document_type": {"type": "string", "enum": ["invoice", "other"]}},
        "required": ["document_type"],
    }
    try:
        result = (chat or chat_for(config)).complete(
            "Tu classes un document. Réponds uniquement par l'objet JSON demandé.",
            "Document : « Facture n° 2026-014, net à payer 1 200 euros. »",
            schema,
        )
    except (httpx.HTTPError, ValueError, KeyError, json.JSONDecodeError) as error:
        raise AIServiceError(_explain(error)) from error
    return {
        "ok": True,
        "answer": result.data.get("document_type"),
        "understood": result.data.get("document_type") == "invoice",
        "duration_ms": result.metrics.get("duration_ms"),
    }


def pull_local_model(
    base_url: str, model: str, post: Callable[..., httpx.Response] = httpx.post
) -> None:
    """Download a model into the local engine. Blocks until Ollama has it."""
    response = post(
        f"{base_url.rstrip('/')}/api/pull",
        json={"model": model, "stream": False},
        timeout=settings.ollama_pull_timeout_seconds,
    )
    response.raise_for_status()
    status = response.json().get("status")
    if status != "success":
        raise AIServiceError(f"Téléchargement interrompu : {status or 'réponse inattendue'}.")
