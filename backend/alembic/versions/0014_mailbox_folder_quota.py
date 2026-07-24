"""Add IMAP folder and synchronization batch configuration.

Revision ID: 0014
Revises: 0013
"""

from alembic import op
import sqlalchemy as sa

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("mailboxes")}
    if "imap_folder" not in columns:
        op.add_column(
            "mailboxes",
            sa.Column("imap_folder", sa.String(length=250), nullable=False, server_default="INBOX"),
        )
    if "sync_batch_size" not in columns:
        op.add_column(
            "mailboxes",
            sa.Column("sync_batch_size", sa.Integer(), nullable=False, server_default="100"),
        )


def downgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("mailboxes")}
    if "sync_batch_size" in columns:
        op.drop_column("mailboxes", "sync_batch_size")
    if "imap_folder" in columns:
        op.drop_column("mailboxes", "imap_folder")
