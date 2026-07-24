"""Track catalog origin on case types.

Revision ID: 0028
Revises: 0027
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("case_types")}
    if "catalog_key" not in columns:
        op.add_column("case_types", sa.Column("catalog_key", sa.String(length=80)))
    if "catalog_version" not in columns:
        op.add_column("case_types", sa.Column("catalog_version", sa.Integer()))
    indexes = {index["name"] for index in inspector.get_indexes("case_types")}
    if "ix_case_types_catalog_key" not in indexes:
        op.create_index("ix_case_types_catalog_key", "case_types", ["catalog_key"])


def downgrade() -> None:
    op.drop_index("ix_case_types_catalog_key", table_name="case_types")
    op.drop_column("case_types", "catalog_version")
    op.drop_column("case_types", "catalog_key")
