"""Provider-independent embeddings with a deterministic offline implementation."""

import hashlib
import math
import time
from dataclasses import dataclass
from typing import Protocol

import httpx
from pydantic import BaseModel, Field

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
    def embed(self, texts: list[str]) -> EmbeddingBatch: ...


class DeterministicEmbeddingProvider:
    """Stable local vectors used only when no external key is configured and by tests."""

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
            "local-hash-v1",
            0,
            round((time.perf_counter() - started) * 1000),
        )


class MistralEmbeddingProvider:
    def embed(self, texts: list[str]) -> EmbeddingBatch:
        started = time.perf_counter()
        response = httpx.post(
            "https://api.mistral.ai/v1/embeddings",
            headers={"Authorization": f"Bearer {settings.mistral_api_key}"},
            json={"model": settings.embedding_model, "input": texts},
            timeout=60,
        )
        response.raise_for_status()
        payload = EmbeddingResponse.model_validate(response.json())
        vectors = [item.embedding for item in payload.data]
        if len(vectors) != len(texts) or any(
            len(vector) != settings.embedding_dimensions for vector in vectors
        ):
            raise ValueError("Dimensions d'embedding invalides")
        return EmbeddingBatch(
            vectors,
            "mistral",
            settings.embedding_model,
            int(payload.usage.get("total_tokens", 0)),
            round((time.perf_counter() - started) * 1000),
        )


def uses_remote_embeddings() -> bool:
    """Deterministic mode must never reach an external provider, key or not."""
    return bool(settings.mistral_api_key) and settings.extraction_provider != "deterministic"


def provider() -> EmbeddingProvider:
    return (
        MistralEmbeddingProvider()
        if uses_remote_embeddings()
        else DeterministicEmbeddingProvider(settings.embedding_dimensions)
    )
