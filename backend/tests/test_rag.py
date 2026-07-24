from types import SimpleNamespace

from app.rag import rank_chunks


def test_rank_chunks_returns_only_supported_passages() -> None:
    chunks = [
        SimpleNamespace(content="Tout changement d'IBAN fournisseur impose une revue humaine."),
        SimpleNamespace(content="La politique de congés annuels est de 25 jours."),
    ]
    ranked = rank_chunks("Contrôler le changement IBAN du fournisseur", chunks)
    assert len(ranked) == 1
    assert ranked[0].item is chunks[0]
    assert ranked[0].score > 0


def test_rank_chunks_returns_no_citation_without_shared_terms() -> None:
    assert rank_chunks("IBAN fournisseur", [SimpleNamespace(content="Politique de congés")]) == []
