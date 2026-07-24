"""Add explicit SMTP transport security mode.

Revision ID: 0017
Revises: 0016
"""

from alembic import op
from sqlalchemy import Column, String, inspect

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "smtp_security" not in columns:
        op.add_column(
            "mailboxes",
            Column("smtp_security", String(20), nullable=False, server_default="auto"),
        )


def downgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "smtp_security" in columns:
        op.drop_column("mailboxes", "smtp_security")
