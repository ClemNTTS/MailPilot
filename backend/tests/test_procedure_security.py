from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models, procedure_service
from app.database import Base, settings
from app.file_security import AntivirusResult


def test_infected_procedure_is_quarantined_before_indexing(monkeypatch) -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    monkeypatch.setattr(settings, "clamav_enabled", True)
    monkeypatch.setattr(procedure_service, "get", lambda key: b"infected")

    class InfectedScanner:
        def __init__(self, host: str, port: int) -> None:
            pass

        def scan(self, data: bytes) -> AntivirusResult:
            return AntivirusResult("infected", signature="Eicar-Test-Signature")

    monkeypatch.setattr(procedure_service, "ClamAVScanner", InfectedScanner)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="procedure-security")
        db.add(org)
        db.flush()
        document = models.ProcedureDocument(
            organization_id=org.id,
            name="Procédure",
            filename="procedure.txt",
            storage_key="procedure",
        )
        db.add(document)
        db.commit()
        result = procedure_service.index_procedure(db, document)
        assert result == {"status": "quarantined", "security_status": "infected"}
        assert document.status == "quarantined"
        assert document.security_detail == "Eicar-Test-Signature"
        assert db.query(models.ProcedureChunk).count() == 0
