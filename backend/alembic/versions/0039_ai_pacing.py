"""Cases analysed per minute, chosen per organization.

Revision ID: 0039
Revises: 0038
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None

COLUMN = "ai_max_cases_per_minute"


def _has_column() -> bool:
    columns = inspect(op.get_bind()).get_columns("organization_settings")
    return any(column["name"] == COLUMN for column in columns)


def upgrade() -> None:
    if not _has_column():
        op.add_column(
            "organization_settings",
            sa.Column(COLUMN, sa.Integer(), nullable=False, server_default="5"),
        )


def downgrade() -> None:
    if _has_column():
        op.drop_column("organization_settings", COLUMN)
