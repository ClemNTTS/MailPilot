"""Track catalog origin on case types.

Revision ID: 0028
Revises: 0027
"""

from alembic import op
import sqlalchemy as sa

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("case_types", sa.Column("catalog_key", sa.String(length=80)))
    op.add_column("case_types", sa.Column("catalog_version", sa.Integer()))
    op.create_index("ix_case_types_catalog_key", "case_types", ["catalog_key"])


def downgrade() -> None:
    op.drop_index("ix_case_types_catalog_key", table_name="case_types")
    op.drop_column("case_types", "catalog_version")
    op.drop_column("case_types", "catalog_key")
