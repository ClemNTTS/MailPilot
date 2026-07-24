"""Store the exact mapped inputs used for generated documents.

Revision ID: 0021
Revises: 0020
"""

from alembic import op
from sqlalchemy import Column, inspect
from sqlalchemy.dialects.postgresql import JSONB

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("generated_documents")
    }
    if "input_snapshot" not in columns:
        op.add_column(
            "generated_documents",
            Column("input_snapshot", JSONB(), nullable=False, server_default="{}"),
        )


def downgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("generated_documents")
    }
    if "input_snapshot" in columns:
        op.drop_column("generated_documents", "input_snapshot")
