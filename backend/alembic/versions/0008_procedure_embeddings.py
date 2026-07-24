"""Add pgvector embeddings to procedure chunks.

Revision ID: 0008
Revises: 0007
"""

from alembic import op
from pgvector.sqlalchemy import Vector
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("procedure_chunks")}
    if "embedding" not in columns:
        op.add_column("procedure_chunks", sa.Column("embedding", Vector(1024), nullable=True))
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_procedure_chunks_embedding_hnsw ON procedure_chunks USING hnsw (embedding vector_cosine_ops)"
    )
    op.execute("UPDATE procedure_documents SET status = 'pending_reindex' WHERE status = 'indexed'")


def downgrade() -> None:
    op.drop_index("ix_procedure_chunks_embedding_hnsw", table_name="procedure_chunks")
    op.drop_column("procedure_chunks", "embedding")
