"""The colour theme each account chose, kept with the account so it follows it everywhere.

Revision ID: 0044
Revises: 0043
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("users")}
    if "theme" not in columns:
        op.add_column(
            "users",
            sa.Column("theme", sa.String(30), nullable=False, server_default="system"),
        )


def downgrade() -> None:
    op.drop_column("users", "theme")
