"""Persist case procedure citations.

Revision ID: 0006
Revises: 0005
"""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("procedure_citations"):
        return
    op.create_table(
        "procedure_citations",
        sa.Column("case_id", sa.String(), nullable=False),
        sa.Column("procedure_document_id", sa.String(), nullable=True),
        sa.Column("procedure_chunk_id", sa.String(), nullable=True),
        sa.Column("conclusion_key", sa.String(length=100), nullable=False),
        sa.Column("conclusion", sa.Text(), nullable=False),
        sa.Column("excerpt", sa.Text(), nullable=True),
        sa.Column("page", sa.Integer(), nullable=True),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["case_id"], ["cases.id"]),
        sa.ForeignKeyConstraint(["procedure_document_id"], ["procedure_documents.id"]),
        sa.ForeignKeyConstraint(["procedure_chunk_id"], ["procedure_chunks.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_procedure_citations_case_id", "procedure_citations", ["case_id"])


def downgrade() -> None:
    op.drop_index("ix_procedure_citations_case_id", table_name="procedure_citations")
    op.drop_table("procedure_citations")
