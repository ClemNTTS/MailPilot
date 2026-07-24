"""Track asynchronous antivirus scans for Office templates.

Revision ID: 0024
Revises: 0023
"""

from alembic import op
from sqlalchemy import Column, String, Text, inspect

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("document_templates")
    }
    if "security_status" not in columns:
        op.add_column(
            "document_templates",
            Column("security_status", String(30), nullable=False, server_default="pending"),
        )
    if "security_detail" not in columns:
        op.add_column("document_templates", Column("security_detail", Text(), nullable=True))


def downgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("document_templates")
    }
    if "security_detail" in columns:
        op.drop_column("document_templates", "security_detail")
    if "security_status" in columns:
        op.drop_column("document_templates", "security_status")
