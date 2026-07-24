"""Persist the latest mailbox synchronization metrics.

Revision ID: 0022
Revises: 0021
"""

from alembic import op
from sqlalchemy import Column, Float, Integer, inspect

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "last_sync_duration_ms" not in columns:
        op.add_column("mailboxes", Column("last_sync_duration_ms", Float(), nullable=True))
    if "last_sync_message_count" not in columns:
        op.add_column(
            "mailboxes",
            Column("last_sync_message_count", Integer(), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "last_sync_message_count" in columns:
        op.drop_column("mailboxes", "last_sync_message_count")
    if "last_sync_duration_ms" in columns:
        op.drop_column("mailboxes", "last_sync_duration_ms")
