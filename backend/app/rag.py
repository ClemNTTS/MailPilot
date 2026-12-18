import re
from dataclasses import dataclass
from sqlalchemy import select
from sqlalchemy.orm import Session

import logging

from . import ai_config, models
from .embeddings import provider

logger = logging.getLogger(__name__)

STOP_WORDS = {
    "avec",
    "dans",
    "des",
    "elle",
    "est",
    "les",
    "pour",
    "que",
    "qui",
    "sur",
    "une",
    "the",
    "and",
    "this",
    "from",
}


def terms(text: str) -> set[str]:
    return {
        word for word in re.findall(r"[a-zà-ÿ0-9]{3,}", text.casefold()) if word not in STOP_WORDS
    }


@dataclass(frozen=True)
class RankedChunk:
    item: models.ProcedureChunk
    score: float


def rank_chunks(
    query: str, chunks: list[models.ProcedureChunk], limit: int = 3
) -> list[RankedChunk]:
    query_terms = terms(query)
    if not query_terms:
        return []
    ranked = []
    for chunk in chunks:
        content_terms = terms(str(getattr(chunk, "content", "")))
        overlap = len(query_terms & content_terms)
        if overlap:
            ranked.append(RankedChunk(chunk, overlap / len(query_terms)))
    return sorted(ranked, key=lambda result: result.score, reverse=True)[:limit]


def chunk_text(text: str, size: int = 1400, overlap: int = 200) -> list[str]:
    cleaned = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not cleaned:
        return []
    chunks = []
    offset = 0
    while offset < len(cleaned):
        end = min(offset + size, len(cleaned))
        candidate = cleaned[offset:end]
        if end < len(cleaned):
            boundary = max(candidate.rfind("\n\n"), candidate.rfind(". "))
            if boundary > size // 2:
                end = offset + boundary + 1
                candidate = cleaned[offset:end]
        chunks.append(candidate.strip())
        if end >= len(cleaned):
            break
        offset = max(end - overlap, offset + 1)
    return chunks


def hybrid_search(
    db: Session, organization_id: str, query: str, limit: int = 5
) -> list[RankedChunk]:
    engine = provider(ai_config.for_organization(db, organization_id))
    row = ai_config.stored(db, organization_id)
    minimum = float(row.rag_min_score) if row and row.rag_min_score is not None else 0.05
    indexed = (
        models.ProcedureDocument.organization_id == organization_id,
        models.ProcedureDocument.status == "indexed",
    )
    # Vectors from two models are not comparable: only chunks embedded by the current one
    # are searched by meaning. The others stay reachable by their words until reindexed.
    comparable = (
        *indexed,
        models.ProcedureChunk.embedding.is_not(None),
        models.ProcedureChunk.metadata_["embedding_model"].as_string() == engine.model,
    )
    vector = None
    if db.scalar(
        select(models.ProcedureChunk.id).join(models.ProcedureDocument).where(*comparable).limit(1)
    ):
        try:
            vector = engine.embed([query]).vectors[0]
        except Exception as exc:
            logger.warning("embedding_unavailable", extra={"error_type": type(exc).__name__})
    if vector is None:
        chunks = db.scalars(
            select(models.ProcedureChunk).join(models.ProcedureDocument).where(*indexed).limit(500)
        ).all()
        return [
            result
            for result in rank_chunks(query, list(chunks), limit=limit)
            if result.score >= minimum
        ]
    distance = models.ProcedureChunk.embedding.cosine_distance(vector).label("distance")
    rows = db.execute(
        select(models.ProcedureChunk, distance)
        .join(models.ProcedureDocument)
        .where(*comparable)
        .order_by(distance)
        .limit(max(limit * 4, 20))
    ).all()
    lexical = {
        result.item.id: result.score
        for result in rank_chunks(query, [row[0] for row in rows], limit=len(rows))
    }
    ranked = []
    for chunk, raw_distance in rows:
        semantic = max(0.0, 1 - float(raw_distance or 1))
        score = 0.7 * semantic + 0.3 * lexical.get(chunk.id, 0)
        if score >= minimum:
            ranked.append(RankedChunk(chunk, score))
    # Chunks still carrying another model's vectors must not vanish while they wait for
    # their reindexing: they compete on their words alone.
    stale = db.scalars(
        select(models.ProcedureChunk)
        .join(models.ProcedureDocument)
        .where(
            *indexed,
            models.ProcedureChunk.metadata_["embedding_model"].as_string() != engine.model,
        )
        .limit(500)
    ).all()
    ranked.extend(
        result for result in rank_chunks(query, list(stale), limit=limit) if result.score >= minimum
    )
    return sorted(ranked, key=lambda result: result.score, reverse=True)[:limit]
