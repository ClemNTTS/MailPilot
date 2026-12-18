import math

from app.embeddings import DeterministicEmbeddingProvider
from app.rag import chunk_text


def test_deterministic_embeddings_are_stable_and_normalized() -> None:
    provider = DeterministicEmbeddingProvider(32)
    first = provider.embed(["contrôle du RIB fournisseur"]).vectors[0]
    second = provider.embed(["contrôle du RIB fournisseur"]).vectors[0]
    assert first == second
    assert math.isclose(math.sqrt(sum(value * value for value in first)), 1.0)


def test_chunking_has_overlap_and_no_empty_chunks() -> None:
    chunks = chunk_text(
        "Une première règle. " + "x" * 120 + "\n\nUne seconde règle. " + "y" * 120,
        size=100,
        overlap=20,
    )
    assert len(chunks) >= 3
    assert all(chunk.strip() for chunk in chunks)


class _Reply:
    def __init__(self, body: dict) -> None:
        self.body = body

    def json(self) -> dict:
        return self.body

    def raise_for_status(self) -> None:
        return None


def test_embeddings_follow_the_ai_engine() -> None:
    from app import ai_config, embeddings

    local = ai_config.AIConfig("ollama", ai_config.OLLAMA_KIND, "http://ollama:11434", "m")
    assert isinstance(embeddings.provider(local), embeddings.OllamaEmbeddingProvider)
    assert embeddings.provider(local).model == "bge-m3"
    mistral = ai_config.AIConfig("mistral", "openai", "https://api.mistral.ai/v1", "m", "k")
    assert embeddings.provider(mistral).model == "mistral-embed"
    openai = ai_config.AIConfig("openai", "openai", "https://api.openai.com/v1", "m", "k")
    assert embeddings.provider(openai).send_dimensions is True
    for config in (
        ai_config.AIConfig("deterministic", "deterministic"),
        ai_config.AIConfig("custom", "openai", "http://vllm/v1", "m"),
        ai_config.AIConfig("openrouter", "openai", "https://openrouter.ai/api/v1", "m", "k"),
    ):
        assert embeddings.provider(config).model == "local-hash-v1"


def test_local_embeddings_stay_on_the_local_engine_and_check_dimensions() -> None:
    import pytest

    from app.embeddings import OllamaEmbeddingProvider

    calls: list[tuple[str, dict]] = []

    def post(url: str, **kwargs):
        calls.append((url, kwargs["json"]))
        return _Reply({"embeddings": [[0.1] * 1024, [0.2] * 1024], "prompt_eval_count": 7})

    batch = OllamaEmbeddingProvider("http://ollama:11434/", "bge-m3", post).embed(["a", "b"])
    assert calls == [("http://ollama:11434/api/embed", {"model": "bge-m3", "input": ["a", "b"]})]
    assert (batch.provider, batch.model, batch.tokens, len(batch.vectors)) == (
        "ollama",
        "bge-m3",
        7,
        2,
    )
    wrong = OllamaEmbeddingProvider(
        "http://ollama:11434", "small", lambda *a, **k: _Reply({"embeddings": [[0.1] * 384]})
    )
    with pytest.raises(ValueError, match="1024"):
        wrong.embed(["a"])
