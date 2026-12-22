"""Persist and constrain all ingestion idempotency keys.

Revision ID: 0013
Revises: 0012
"""

from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("email_messages")}
    if "provider_uid" not in columns:
        op.add_column("email_messages", sa.Column("provider_uid", sa.Integer(), nullable=True))
    if "content_hash" not in columns:
        op.add_column(
            "email_messages", sa.Column("content_hash", sa.String(length=64), nullable=True)
        )
    inspector = sa.inspect(op.get_bind())
    constraints = {
        frozenset(item.get("column_names") or [])
        for item in inspector.get_unique_constraints("email_messages")
    }
    if frozenset({"mailbox_id", "provider_uid"}) not in constraints:
        op.create_unique_constraint(
            "uq_email_messages_mailbox_uid", "email_messages", ["mailbox_id", "provider_uid"]
        )
    if frozenset({"mailbox_id", "content_hash"}) not in constraints:
        op.create_unique_constraint(
            "uq_email_messages_mailbox_hash", "email_messages", ["mailbox_id", "content_hash"]
        )
    if "ix_email_messages_content_hash" not in {
        item["name"] for item in inspector.get_indexes("email_messages")
    }:
        op.create_index("ix_email_messages_content_hash", "email_messages", ["content_hash"])
    attachment_constraints = {
        frozenset(item.get("column_names") or [])
        for item in inspector.get_unique_constraints("attachments")
    }
    if frozenset({"case_id", "sha256"}) not in attachment_constraints:
        op.create_unique_constraint(
            "uq_attachments_case_hash", "attachments", ["case_id", "sha256"]
        )


def downgrade() -> None:
    # A database built from the models (0001) names its constraints itself: only the
    # ones this migration created are removed, and only if they are there.
    op.execute("ALTER TABLE attachments DROP CONSTRAINT IF EXISTS uq_attachments_case_hash")
    op.execute("DROP INDEX IF EXISTS ix_email_messages_content_hash")
    op.execute("ALTER TABLE email_messages DROP CONSTRAINT IF EXISTS uq_email_messages_mailbox_hash")
    op.execute("ALTER TABLE email_messages DROP CONSTRAINT IF EXISTS uq_email_messages_mailbox_uid")
    op.drop_column("email_messages", "content_hash")
    op.drop_column("email_messages", "provider_uid")
