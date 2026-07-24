"""Add Gmail and Microsoft OAuth connections.

Revision ID: 0030
Revises: 0029
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if inspect(op.get_bind()).has_table("oauth_connections"):
        return
    op.add_column(
        "mailboxes",
        sa.Column(
            "auth_mode",
            sa.String(length=20),
            nullable=False,
            server_default="password",
        ),
    )
    op.create_table(
        "oauth_connections",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("mailbox_id", sa.String(), nullable=False),
        sa.Column("provider", sa.String(length=30), nullable=False),
        sa.Column("encrypted_access_token", sa.Text(), nullable=False),
        sa.Column("encrypted_refresh_token", sa.Text()),
        sa.Column("token_expires_at", sa.DateTime()),
        sa.Column("scopes", sa.JSON(), nullable=False),
        sa.Column("external_account_id", sa.String(length=320)),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("token_version", sa.Integer(), nullable=False),
        sa.Column("last_rotated_at", sa.DateTime()),
        sa.Column("last_diagnostic_at", sa.DateTime()),
        sa.Column("revoked_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["mailbox_id"], ["mailboxes.id"]),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("mailbox_id"),
    )
    op.create_index(
        "ix_oauth_connections_organization_id",
        "oauth_connections",
        ["organization_id"],
    )
    op.create_index("ix_oauth_connections_mailbox_id", "oauth_connections", ["mailbox_id"])
    op.create_index("ix_oauth_connections_provider", "oauth_connections", ["provider"])
    op.create_table(
        "oauth_authorization_states",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("mailbox_id", sa.String(), nullable=False),
        sa.Column("provider", sa.String(length=30), nullable=False),
        sa.Column("state_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("used_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["mailbox_id"], ["mailboxes.id"]),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("state_hash"),
    )
    op.create_index(
        "ix_oauth_authorization_states_organization_id",
        "oauth_authorization_states",
        ["organization_id"],
    )
    op.create_index(
        "ix_oauth_authorization_states_state_hash",
        "oauth_authorization_states",
        ["state_hash"],
    )


def downgrade() -> None:
    op.drop_table("oauth_authorization_states")
    op.drop_table("oauth_connections")
    op.drop_column("mailboxes", "auth_mode")
