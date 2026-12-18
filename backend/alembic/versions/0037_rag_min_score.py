"""Retrieval relevance threshold chosen per organization.

Revision ID: 0037
Revises: 0036
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def _has_column() -> bool:
    columns = inspect(op.get_bind()).get_columns("organization_settings")
    return any(column["name"] == "rag_min_score" for column in columns)


def upgrade() -> None:
    if not _has_column():
        op.add_column(
            "organization_settings",
            sa.Column("rag_min_score", sa.Float(), nullable=False, server_default="0.05"),
        )


def downgrade() -> None:
    if _has_column():
        op.drop_column("organization_settings", "rag_min_score")
