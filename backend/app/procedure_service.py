from sqlalchemy.orm import Session

from . import ai_config, models
from .database import settings
from .document_text import extract
from .embeddings import provider
from .file_security import ClamAVScanner, detect_mime
from .rag import chunk_text
from .storage import get


def index_procedure(db: Session, document: models.ProcedureDocument) -> dict:
    document_id = document.id
    document.status = "indexing"
    db.commit()
    try:
        data = get(document.storage_key)
        if settings.clamav_enabled:
            scan = ClamAVScanner(settings.clamav_host, settings.clamav_port).scan(data)
            document.security_status = scan.status
            document.security_detail = scan.signature or scan.detail
            if scan.status == "infected":
                document.status = "quarantined"
                db.commit()
                return {"status": "quarantined", "security_status": "infected"}
            if scan.status != "clean":
                raise RuntimeError("Analyse antivirus indisponible")
        else:
            document.security_status = "not_enabled"
            document.security_detail = None
        text, pages = extract(data, detect_mime(data, document.filename), document.filename)
        chunks = chunk_text(text)
        if not chunks:
            raise ValueError("Aucun texte exploitable dans la procédure")
        batch = provider(ai_config.for_organization(db, document.organization_id)).embed(chunks)
        metadata = {
            "pages": pages,
            "embedding_provider": batch.provider,
            "embedding_model": batch.model,
            "embedding_tokens": batch.tokens,
            "embedding_duration_ms": batch.duration_ms,
        }
        existing = (
            db.query(models.ProcedureChunk)
            .filter_by(procedure_document_id=document.id)
            .order_by(models.ProcedureChunk.chunk_index)
            .all()
        )
        if [item.content for item in existing] == chunks:
            # Same text, new vectors: keep the rows so the citations of past cases hold.
            for item, embedding in zip(existing, batch.vectors, strict=True):
                item.embedding = embedding
                item.metadata_ = dict(metadata)
        else:
            if existing:
                # Past citations keep their own excerpt; only the link to the row goes.
                db.query(models.ProcedureCitation).filter(
                    models.ProcedureCitation.procedure_chunk_id.in_([item.id for item in existing])
                ).update({"procedure_chunk_id": None}, synchronize_session=False)
                for item in existing:
                    db.delete(item)
                db.flush()
            for index, (content, embedding) in enumerate(zip(chunks, batch.vectors, strict=True)):
                db.add(
                    models.ProcedureChunk(
                        procedure_document_id=document.id,
                        content=content,
                        chunk_index=index,
                        page=None,
                        embedding=embedding,
                        metadata_=dict(metadata),
                    )
                )
        db.query(models.ProcedureDocument).filter(
            models.ProcedureDocument.organization_id == document.organization_id,
            models.ProcedureDocument.name == document.name,
            models.ProcedureDocument.id != document.id,
            models.ProcedureDocument.status == "indexed",
        ).update({"status": "superseded"}, synchronize_session=False)
        document.status = "indexed"
        db.commit()
        return {
            "status": "indexed",
            "chunks": len(chunks),
            "provider": batch.provider,
            "tokens": batch.tokens,
            "version": document.version,
        }
    except Exception:
        db.rollback()
        failed_document = db.get(models.ProcedureDocument, document_id)
        if failed_document:
            failed_document.status = "failed"
            db.commit()
        raise
