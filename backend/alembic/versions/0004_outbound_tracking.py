"""Track outbound messages and automatic reply limits.

Revision ID: 0004
Revises: 0003
"""

from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    case_columns = {column["name"] for column in inspector.get_columns("cases")}
    message_columns = {column["name"] for column in inspector.get_columns("email_messages")}
    if "auto_reply_count" not in case_columns:
        op.add_column(
            "cases", sa.Column("auto_reply_count", sa.Integer(), nullable=False, server_default="0")
        )
    if "last_auto_reply_at" not in case_columns:
        op.add_column("cases", sa.Column("last_auto_reply_at", sa.DateTime(), nullable=True))
    if "sent_at" not in message_columns:
        op.add_column("email_messages", sa.Column("sent_at", sa.DateTime(), nullable=True))
    if "send_status" not in message_columns:
        op.add_column(
            "email_messages", sa.Column("send_status", sa.String(length=30), nullable=True)
        )
    if "send_error" not in message_columns:
        op.add_column("email_messages", sa.Column("send_error", sa.Text(), nullable=True))
    if "idempotency_key" not in message_columns:
        op.add_column(
            "email_messages", sa.Column("idempotency_key", sa.String(length=64), nullable=True)
        )
    if "ix_email_messages_idempotency_key" not in {
        index["name"] for index in inspector.get_indexes("email_messages")
    }:
        op.create_index(
            "ix_email_messages_idempotency_key", "email_messages", ["idempotency_key"], unique=True
        )


def downgrade() -> None:
    op.drop_index("ix_email_messages_idempotency_key", table_name="email_messages")
    op.drop_column("email_messages", "idempotency_key")
    op.drop_column("email_messages", "send_error")
    op.drop_column("email_messages", "send_status")
    op.drop_column("email_messages", "sent_at")
    op.drop_column("cases", "last_auto_reply_at")
    op.drop_column("cases", "auto_reply_count")
