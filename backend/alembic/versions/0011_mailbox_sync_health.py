"""Track mailbox synchronization health.

Revision ID: 0011
Revises: 0010
"""

from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("mailboxes")}
    if "last_sync_at" not in columns:
        op.add_column("mailboxes", sa.Column("last_sync_at", sa.DateTime(), nullable=True))
    if "last_sync_error" not in columns:
        op.add_column("mailboxes", sa.Column("last_sync_error", sa.Text(), nullable=True))


def downgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("mailboxes")}
    if "last_sync_error" in columns:
        op.drop_column("mailboxes", "last_sync_error")
    if "last_sync_at" in columns:
        op.drop_column("mailboxes", "last_sync_at")
