"""What only the production database can answer: its migrations and its vector search.

Skipped without ``TEST_DATABASE_URL``; CI runs it against pgvector/pgvector:pg16, the
image the Compose file ships.
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from alembic.config import Config
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.orm import Session

from app import models, rag
from app.database import Base, settings
from app.embeddings import DeterministicEmbeddingProvider
from conftest import TEST_DATABASE_URL, empty_postgres

pytestmark = [pytest.mark.postgres, pytest.mark.postgres_only]

BACKEND = Path(__file__).resolve().parents[1]
HEAD = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini"))).get_current_head()


def alembic(*arguments: str) -> None:
    """Run a migration command the way an installation does: as its own process."""
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *arguments],
        cwd=BACKEND,
        env={**os.environ, "DATABASE_URL": TEST_DATABASE_URL},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr[-2000:]


def tables(engine: Engine) -> set[str]:
    return set(inspect(engine).get_table_names()) - {"alembic_version"}


@pytest.fixture
def empty() -> Engine:
    engine = empty_postgres()
    yield engine
    engine.dispose()


def test_migrations_build_the_schema_the_code_expects(empty: Engine) -> None:
    alembic("upgrade", "head")
    with empty.connect() as connection:
        assert connection.scalar(text("SELECT version_num FROM alembic_version")) == HEAD
        drift = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    # A model changed without its migration, or the reverse, shows here.
    assert drift == []
    assert tables(empty) == set(Base.metadata.tables)


def test_migrations_go_all_the_way_back_and_forth(empty: Engine) -> None:
    alembic("upgrade", "head")
    alembic("downgrade", "base")
    assert tables(empty) == set()
    alembic("upgrade", "head")
    assert tables(empty) == set(Base.metadata.tables)


def test_the_last_migration_keeps_the_data_and_adds_its_indexes(empty: Engine) -> None:
    alembic("upgrade", "0046")
    with Session(empty) as db:
        organization = models.Organization(name="Acme", slug="acme")
        db.add(organization)
        db.flush()
        db.add(
            models.AuditEvent(
                organization_id=organization.id,
                event_type="note",
                entity_type="organization",
                entity_id=organization.id,
                message="Avant la migration",
            )
        )
        db.commit()
    alembic("upgrade", "head")
    with Session(empty) as db:
        assert db.scalar(select(models.AuditEvent.message)) == "Avant la migration"
    names = {index["name"] for index in inspect(empty).get_indexes("audit_events")}
    assert {"ix_audit_events_organization_created", "ix_audit_events_entity"} <= names
    alembic("downgrade", "0046")
    names = {index["name"] for index in inspect(empty).get_indexes("audit_events")}
    assert "ix_audit_events_entity" not in names


# --- vector search -------------------------------------------------------------------------

PASSAGES = [
    "Tout changement d’IBAN fournisseur impose un contre-appel téléphonique.",
    "Les notes de frais sont remboursées sous trente jours.",
    "Le télétravail est ouvert deux jours par semaine.",
]


def procedure(db: Session, organization_id: str, passages: list[str], model: str | None) -> None:
    document = models.ProcedureDocument(
        organization_id=organization_id,
        name="Procédure",
        filename="procedure.pdf",
        storage_key=f"procedures/{organization_id}/{model}",
        status="indexed",
    )
    db.add(document)
    db.flush()
    vectors = DeterministicEmbeddingProvider().embed(passages).vectors
    for index, (content, vector) in enumerate(zip(passages, vectors, strict=True)):
        db.add(
            models.ProcedureChunk(
                procedure_document_id=document.id,
                content=content,
                chunk_index=index,
                embedding=vector if model else None,
                metadata_={"embedding_model": model} if model else {},
            )
        )
    db.flush()


@pytest.fixture
def library(database_engine: Engine, monkeypatch: pytest.MonkeyPatch):
    """Two organisations, each with its procedures, embedded by the offline model."""
    monkeypatch.setattr(settings, "extraction_provider", "deterministic")
    with Session(database_engine, expire_on_commit=False) as db:
        acme = models.Organization(name="Acme", slug="acme")
        other = models.Organization(name="Other", slug="other")
        db.add_all([acme, other])
        db.flush()
        model = DeterministicEmbeddingProvider.model
        procedure(db, acme.id, PASSAGES, model)
        procedure(
            db, other.id, ["Chez le voisin, un changement d’IBAN se fait sans contrôle."], model
        )
        db.commit()
        yield db, acme.id, other.id


def test_pgvector_stores_and_orders_by_cosine_distance(library) -> None:
    db, _acme, _other = library
    query = DeterministicEmbeddingProvider().embed([PASSAGES[1]]).vectors[0]
    distance = models.ProcedureChunk.embedding.cosine_distance(query)
    nearest, value = db.execute(
        select(models.ProcedureChunk.content, distance).order_by(distance).limit(1)
    ).one()
    assert nearest == PASSAGES[1]
    assert value == pytest.approx(0, abs=1e-6)
    stored = db.scalar(select(models.ProcedureChunk.embedding).limit(1))
    assert len(stored) == 1024


def test_the_search_returns_the_closest_passage_of_the_organisation(library) -> None:
    db, acme, other = library
    found = rag.hybrid_search(db, acme, "changement IBAN fournisseur contre-appel", limit=2)
    assert found and found[0].item.content == PASSAGES[0]
    assert all("voisin" not in result.item.content for result in found)
    # Scores go down, and the passage about telework is not dragged in by the vectors.
    assert [result.score for result in found] == sorted(
        (result.score for result in found), reverse=True
    )
    theirs = rag.hybrid_search(db, other, "changement IBAN", limit=5)
    assert [result.item.content for result in theirs] == [
        "Chez le voisin, un changement d’IBAN se fait sans contrôle."
    ]


def test_vectors_of_another_model_are_left_out_of_the_comparison(library) -> None:
    db, acme, _other = library
    procedure(db, acme, ["Un changement d’IBAN demande aussi un courrier signé."], "another-model")
    procedure(db, acme, ["Un changement d’IBAN se note au registre."], None)
    db.commit()
    found = rag.hybrid_search(db, acme, "changement IBAN", limit=5)
    contents = {result.item.content for result in found}
    # The current model's passage is found by meaning, the stale one by its words; the
    # passage that was never embedded waits for its indexing.
    assert PASSAGES[0] in contents
    assert "Un changement d’IBAN demande aussi un courrier signé." in contents
    assert "Un changement d’IBAN se note au registre." not in contents


def test_a_vector_of_the_wrong_size_is_refused(library) -> None:
    from sqlalchemy.exc import DataError, StatementError

    db, _acme, _other = library
    chunk = db.scalar(select(models.ProcedureChunk).limit(1))
    chunk.embedding = [0.1, 0.2, 0.3]
    with pytest.raises((DataError, StatementError)):
        db.commit()
    db.rollback()
