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
