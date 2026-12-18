"""Provider-independent embeddings with a deterministic offline implementation."""

import hashlib
import math
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

import httpx
from pydantic import BaseModel, Field

from . import ai_config
from .database import settings


class EmbeddingItem(BaseModel):
    embedding: list[float] = Field(min_length=1)


class EmbeddingResponse(BaseModel):
    data: list[EmbeddingItem] = Field(min_length=1)
    usage: dict = Field(default_factory=dict)


@dataclass(frozen=True)
class EmbeddingBatch:
    vectors: list[list[float]]
    provider: str
    model: str
    tokens: int
    duration_ms: int


class EmbeddingProvider(Protocol):
    model: str

    def embed(self, texts: list[str]) -> EmbeddingBatch: ...


class DeterministicEmbeddingProvider:
    """Stable local vectors used only when no external key is configured and by tests."""

    model = "local-hash-v1"

    def __init__(self, dimensions: int = 1024) -> None:
        self.dimensions = dimensions

    def embed(self, texts: list[str]) -> EmbeddingBatch:
        started = time.perf_counter()
        vectors = []
        for text in texts:
            vector = [0.0] * self.dimensions
            for token in text.casefold().split():
                digest = hashlib.sha256(token.encode()).digest()
                index = int.from_bytes(digest[:4], "big") % self.dimensions
                vector[index] += 1 if digest[4] % 2 else -1
            norm = math.sqrt(sum(value * value for value in vector)) or 1
            vectors.append([value / norm for value in vector])
        return EmbeddingBatch(
            vectors,
            "deterministic",
            self.model,
            0,
            round((time.perf_counter() - started) * 1000),
        )


class HostedEmbeddingProvider:
    """Embeddings from a service that speaks the OpenAI format (Mistral, OpenAI)."""

    def __init__(
        self,
        label: str,
        base_url: str,
        api_key: str,
        model: str,
        *,
        send_dimensions: bool = False,
        post: Callable[..., httpx.Response] = httpx.post,
    ) -> None:
        self.label, self.base_url, self.api_key, self.model = label, base_url, api_key, model
        self.send_dimensions = send_dimensions
        self.post = post

    def embed(self, texts: list[str]) -> EmbeddingBatch:
        started = time.perf_counter()
        body: dict = {"model": self.model, "input": texts}
        if self.send_dimensions:
            body["dimensions"] = settings.embedding_dimensions
        response = self.post(
            f"{self.base_url.rstrip('/')}/embeddings",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json=body,
            timeout=60,
        )
        response.raise_for_status()
        payload = EmbeddingResponse.model_validate(response.json())
        vectors = _checked([item.embedding for item in payload.data], len(texts))
        return EmbeddingBatch(
            vectors,
            self.label,
            self.model,
            int(payload.usage.get("total_tokens", 0)),
            round((time.perf_counter() - started) * 1000),
        )


class OllamaEmbeddingProvider:
    """Embeddings computed on the installation's own machine: no text leaves it."""

    label = "ollama"

    def __init__(
        self,
        base_url: str | None = None,
        model: str | None = None,
        post: Callable[..., httpx.Response] = httpx.post,
    ) -> None:
        self.base_url = (base_url or settings.ollama_base_url).rstrip("/")
        self.model = model or settings.ollama_embedding_model
        self.post = post

    def embed(self, texts: list[str]) -> EmbeddingBatch:
        started = time.perf_counter()
        response = self.post(
            f"{self.base_url}/api/embed",
            json={"model": self.model, "input": texts},
            timeout=settings.ollama_timeout_seconds,
        )
        response.raise_for_status()
        payload = response.json()
        vectors = _checked(payload.get("embeddings") or [], len(texts))
        return EmbeddingBatch(
            vectors,
            self.label,
            self.model,
            int(payload.get("prompt_eval_count") or 0),
            round((time.perf_counter() - started) * 1000),
        )


def _checked(vectors: list[list[float]], expected: int) -> list[list[float]]:
    if len(vectors) != expected or any(
        len(vector) != settings.embedding_dimensions for vector in vectors
    ):
        raise ValueError(
            f"Le modèle d'embedding doit produire {settings.embedding_dimensions} dimensions."
        )
    return vectors


def provider(config: ai_config.AIConfig | None = None) -> EmbeddingProvider:
    """Embeddings follow the AI engine: local engine, local vectors.

    A hosted service without a known 1024-dimension embedding model (OpenRouter, a custom
    address) falls back to the offline hash, which keeps retrieval working on shared words.
    Deterministic mode never reaches a model, key or not.
    """
    config = config or ai_config.active()
    if config.kind == ai_config.OLLAMA_KIND:
        return OllamaEmbeddingProvider(config.base_url)
    if config.kind == ai_config.OPENAI_KIND and config.api_key:
        if config.provider == "mistral":
            return HostedEmbeddingProvider(
                "mistral", config.base_url, config.api_key, settings.embedding_model
            )
        if config.provider == "openai":
            return HostedEmbeddingProvider(
                "openai",
                config.base_url,
                config.api_key,
                "text-embedding-3-small",
                send_dimensions=True,
            )
    return DeterministicEmbeddingProvider(settings.embedding_dimensions)
