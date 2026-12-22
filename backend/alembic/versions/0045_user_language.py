"""The language each account reads the screens in. Empty means: follow the browser.

Revision ID: 0045
Revises: 0044
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("users")}
    if "language" not in columns:
        op.add_column("users", sa.Column("language", sa.String(5), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "language")
