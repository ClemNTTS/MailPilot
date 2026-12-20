"""Expiry date of a sign-in application's secret, to warn before mailboxes stop.

Revision ID: 0040
Revises: 0039
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None

TABLE = "oauth_app_credentials"
COLUMN = "secret_expires_on"


def _has_column() -> bool:
    return any(column["name"] == COLUMN for column in inspect(op.get_bind()).get_columns(TABLE))


def upgrade() -> None:
    if not _has_column():
        op.add_column(TABLE, sa.Column(COLUMN, sa.Date(), nullable=True))


def downgrade() -> None:
    if _has_column():
        op.drop_column(TABLE, COLUMN)
