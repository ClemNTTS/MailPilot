import hashlib

from fastapi import APIRouter, Depends, File, Form, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import ai_config, models
from ..api.dependencies import require, error, paginate, tenant_item
from ..database import get_db
from ..embeddings import provider as embedding_provider
from ..file_security import inspect_file
from ..rag import hybrid_search
from ..services import audit
from ..storage import put
from ..workers import index_procedure
from .responses import (
    ProcedureDetailOut,
    ProcedurePage,
    ProcedureQueuedOut,
    ProcedureReindexOut,
    ProcedureSearchOut,
)

router = APIRouter(prefix="/api/v1/procedures", tags=["procedures"])


@router.get("", response_model=ProcedurePage)
def list_procedures(
    page: int = 1,
    page_size: int = 25,
    user: models.User = Depends(require("procedures.view")),
    db: Session = Depends(get_db),
):
    statement = (
        select(models.ProcedureDocument)
        .where(models.ProcedureDocument.organization_id == user.organization_id)
        .order_by(models.ProcedureDocument.created_at.desc())
    )
    return paginate(db, statement, page, page_size)


@router.post("", response_model=ProcedureQueuedOut)
async def upload_procedure(
    name: str = Form(...),
    description: str = Form(""),
    file: UploadFile = File(...),
    user: models.User = Depends(require("procedures.manage")),
    db: Session = Depends(get_db),
):
    data = await file.read()
    org_settings = db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == user.organization_id
        )
    )
    maximum = (org_settings.attachment_max_size_mb if org_settings else 15) * 1024 * 1024
    inspection = inspect_file(data, file.filename, file.content_type or "", maximum)
    if not inspection.accepted:
        error(
            inspection.reason or "unsupported_file_type",
            "Le document ne respecte pas la politique de sécurité",
        )
    digest = hashlib.sha256(data).hexdigest()
    key = f"{user.organization_id}/procedures/{digest}-{inspection.filename}"
    put(key, data, inspection.detected_mime)
    latest = (
        db.scalar(
            select(func.max(models.ProcedureDocument.version)).where(
                models.ProcedureDocument.organization_id == user.organization_id,
                models.ProcedureDocument.name == name,
            )
        )
        or 0
    )
    document = models.ProcedureDocument(
        organization_id=user.organization_id,
        name=name,
        description=description,
        filename=inspection.filename,
        mime_type=inspection.detected_mime,
        storage_key=key,
        version=latest + 1,
        status="queued",
    )
    db.add(document)
    db.flush()
    audit(
        db,
        user.organization_id,
        "procedure_uploaded",
        "procedure",
        document.id,
        "Procédure importée et mise en file",
        user_id=user.id,
        after={
            "sha256": digest,
            "mime_type": inspection.detected_mime,
            "version": document.version,
        },
    )
    db.commit()
    task = index_procedure.delay(document.id)
    return {
        "id": document.id,
        "name": document.name,
        "filename": document.filename,
        "version": document.version,
        "status": document.status,
        "task_id": task.id,
    }


@router.get("/{procedure_id}", response_model=ProcedureDetailOut)
def procedure_detail(
    procedure_id: str,
    user: models.User = Depends(require("procedures.view")),
    db: Session = Depends(get_db),
):
    document = tenant_item(db, models.ProcedureDocument, procedure_id, user)
    chunks = db.scalars(
        select(models.ProcedureChunk)
        .where(models.ProcedureChunk.procedure_document_id == document.id)
        .order_by(models.ProcedureChunk.chunk_index)
    ).all()
    versions = db.scalars(
        select(models.ProcedureDocument)
        .where(
            models.ProcedureDocument.organization_id == user.organization_id,
            models.ProcedureDocument.name == document.name,
        )
        .order_by(models.ProcedureDocument.version.desc())
    ).all()
    return {
        "document": document,
        "versions": versions,
        "chunks": [
            {
                "id": item.id,
                "content": item.content,
                "page": item.page,
                "section": item.section,
                "chunk_index": item.chunk_index,
                "embedding_model": (item.metadata_ or {}).get("embedding_model"),
            }
            for item in chunks
        ],
    }


@router.post("/{procedure_id}/reindex", response_model=ProcedureReindexOut)
def reindex_procedure(
    procedure_id: str,
    user: models.User = Depends(require("procedures.manage")),
    db: Session = Depends(get_db),
):
    document = tenant_item(db, models.ProcedureDocument, procedure_id, user)
    document.status = "queued"
    audit(
        db,
        user.organization_id,
        "procedure_reindex_queued",
        "procedure",
        document.id,
        "Réindexation de la procédure mise en file",
        user_id=user.id,
    )
    db.commit()
    task = index_procedure.delay(document.id)
    return {"id": document.id, "status": "queued", "task_id": task.id}


@router.delete("/{procedure_id}", status_code=204)
def delete_procedure(
    procedure_id: str,
    user: models.User = Depends(require("procedures.delete")),
    db: Session = Depends(get_db),
):
    document = tenant_item(db, models.ProcedureDocument, procedure_id, user)
    document.status = "deleted"
    audit(
        db,
        user.organization_id,
        "procedure_deleted",
        "procedure",
        document.id,
        "Procédure supprimée logiquement",
        user_id=user.id,
    )
    db.commit()
    return Response(status_code=204)


@router.post("/search", response_model=ProcedureSearchOut)
def search_procedures(
    body: dict,
    user: models.User = Depends(require("procedures.view")),
    db: Session = Depends(get_db),
):
    query = str(body.get("query", "")).strip()
    if not query:
        error("query_required", "Saisissez une question")
    ranked = hybrid_search(db, user.organization_id, query)
    hits = [
        {
            "chunk_id": result.item.id,
            "procedure_id": result.item.procedure_document_id,
            "excerpt": result.item.content[:500],
            "page": result.item.page,
            "score": round(result.score, 4),
        }
        for result in ranked
    ]
    return {
        "answer": "Sources pertinentes trouvées." if hits else "Source insuffisante.",
        "citations": hits,
        "embedding_model": embedding_provider(
            ai_config.for_organization(db, user.organization_id)
        ).model,
    }
