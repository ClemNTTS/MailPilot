"""Allow administrators to pause automatic IMAP synchronization.

Revision ID: 0018
Revises: 0017
"""

from alembic import op
from sqlalchemy import Boolean, Column, inspect

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "sync_enabled" not in columns:
        op.add_column(
            "mailboxes",
            Column("sync_enabled", Boolean(), nullable=False, server_default="true"),
        )


def downgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "sync_enabled" in columns:
        op.drop_column("mailboxes", "sync_enabled")
