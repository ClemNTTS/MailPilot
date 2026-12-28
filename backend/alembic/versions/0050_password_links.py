"""Password links, and the mark of a password somebody else chose.

``users.must_change_password`` is set when an administrator (or the server command) gave
the account its password: the person has to choose their own before anything else.
``users.sessions_closed_at`` says when the sessions of the account were last closed: an
access token written before is refused.
``password_links`` keeps, hashed, the single-use links sent by e-mail to choose a password:
an invitation or a reset, each with its expiry.

Going back drops the columns and the table: links already sent stop working, and accounts
with a password chosen by somebody else are no longer asked to change it.

Revision ID: 0050
Revises: 0049
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = inspect(op.get_bind())
    if "must_change_password" not in {c["name"] for c in inspector.get_columns("users")}:
        op.add_column(
            "users",
            sa.Column(
                "must_change_password", sa.Boolean(), nullable=False, server_default=sa.false()
            ),
        )
    if "sessions_closed_at" not in {c["name"] for c in inspector.get_columns("users")}:
        op.add_column("users", sa.Column("sessions_closed_at", sa.DateTime(), nullable=True))
    if "password_links" not in inspector.get_table_names():
        op.create_table(
            "password_links",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("purpose", sa.String(20), nullable=False),
            sa.Column("token_hash", sa.String(64), nullable=False),
            sa.Column("expires_at", sa.DateTime(), nullable=False),
            sa.Column("used_at", sa.DateTime(), nullable=True),
            sa.Column("created_by_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        )
        op.create_index("ix_password_links_user_id", "password_links", ["user_id"])
        op.create_index(
            "ix_password_links_token_hash", "password_links", ["token_hash"], unique=True
        )


def downgrade() -> None:
    inspector = inspect(op.get_bind())
    if "password_links" in inspector.get_table_names():
        op.drop_table("password_links")
    for name in ("sessions_closed_at", "must_change_password"):
        if name in {c["name"] for c in inspector.get_columns("users")}:
            op.drop_column("users", name)
