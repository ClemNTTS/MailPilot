from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import embeddings, models, procedure_service
from app.database import Base


class Engine:
    def __init__(self, model: str) -> None:
        self.model = model

    def embed(self, texts: list[str]) -> embeddings.EmbeddingBatch:
        return embeddings.EmbeddingBatch([[0.5] * 1024 for _ in texts], "test", self.model, 0, 0)


def _setup(
    monkeypatch, text: list[str], model: list[str]
) -> tuple[Session, models.ProcedureDocument]:
    monkeypatch.setattr(procedure_service, "get", lambda key: b"x")
    monkeypatch.setattr(procedure_service, "detect_mime", lambda data, name: "text/plain")
    monkeypatch.setattr(procedure_service, "extract", lambda data, mime, name: (text[0], 1))
    monkeypatch.setattr(procedure_service, "provider", lambda config: Engine(model[0]))
    monkeypatch.setattr(procedure_service.settings, "clamav_enabled", False)
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    db = Session(engine)
    organization = models.Organization(name="Org", slug="org")
    db.add(organization)
    db.flush()
    document = models.ProcedureDocument(
        organization_id=organization.id,
        name="Contrôle",
        filename="p.txt",
        storage_key="k",
        version=1,
        status="queued",
    )
    db.add(document)
    db.commit()
    return db, document


def _cite(db: Session, document: models.ProcedureDocument) -> models.ProcedureCitation:
    chunk = db.query(models.ProcedureChunk).one()
    kind = models.CaseType(organization_id=document.organization_id, family_id="f", name="T")
    db.add(kind)
    db.flush()
    case = models.Case(
        organization_id=document.organization_id,
        case_type_id=kind.id,
        external_reference="REF-1",
        title="Dossier",
        sender_email="a@example.com",
    )
    db.add(case)
    db.flush()
    citation = models.ProcedureCitation(
        case_id=case.id,
        procedure_document_id=document.id,
        procedure_chunk_id=chunk.id,
        conclusion="c",
        excerpt=chunk.content,
    )
    db.add(citation)
    db.commit()
    return citation


def test_reindexing_a_cited_procedure_keeps_its_citations(monkeypatch) -> None:
    text, model = ["Tout changement de RIB exige un contre-appel."], ["hash"]
    db, document = _setup(monkeypatch, text, model)
    procedure_service.index_procedure(db, document)
    citation = _cite(db, document)
    chunk_id = citation.procedure_chunk_id
    model[0] = "bge-m3"
    assert procedure_service.index_procedure(db, document)["status"] == "indexed"
    chunk = db.query(models.ProcedureChunk).one()
    assert chunk.id == chunk_id and chunk.metadata_["embedding_model"] == "bge-m3"
    db.refresh(citation)
    assert citation.procedure_chunk_id == chunk_id


def test_reindexing_changed_text_detaches_past_citations_without_failing(monkeypatch) -> None:
    text, model = ["Ancien texte de la procédure."], ["hash"]
    db, document = _setup(monkeypatch, text, model)
    procedure_service.index_procedure(db, document)
    citation = _cite(db, document)
    text[0] = "Nouveau texte de la procédure."
    assert procedure_service.index_procedure(db, document)["status"] == "indexed"
    db.refresh(citation)
    assert citation.procedure_chunk_id is None
    assert citation.excerpt == "Ancien texte de la procédure."
    assert db.query(models.ProcedureChunk).one().content == "Nouveau texte de la procédure."
