import re
from dataclasses import dataclass
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .embeddings import provider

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
    available = db.scalar(
        select(models.ProcedureChunk.id)
        .join(models.ProcedureDocument)
        .where(
            models.ProcedureDocument.organization_id == organization_id,
            models.ProcedureDocument.status == "indexed",
            models.ProcedureChunk.embedding.is_not(None),
        )
        .limit(1)
    )
    if not available:
        return []
    vector = provider().embed([query]).vectors[0]
    distance = models.ProcedureChunk.embedding.cosine_distance(vector).label("distance")
    rows = db.execute(
        select(models.ProcedureChunk, distance)
        .join(models.ProcedureDocument)
        .where(
            models.ProcedureDocument.organization_id == organization_id,
            models.ProcedureDocument.status == "indexed",
            models.ProcedureChunk.embedding.is_not(None),
        )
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
        if score > 0.05:
            ranked.append(RankedChunk(chunk, score))
    return sorted(ranked, key=lambda result: result.score, reverse=True)[:limit]
