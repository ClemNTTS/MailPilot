"""Track antivirus status for imported procedures.

Revision ID: 0023
Revises: 0022
"""

from alembic import op
from sqlalchemy import Column, String, Text, inspect

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("procedure_documents")
    }
    if "security_status" not in columns:
        op.add_column(
            "procedure_documents",
            Column("security_status", String(30), nullable=False, server_default="pending"),
        )
    if "security_detail" not in columns:
        op.add_column(
            "procedure_documents",
            Column("security_detail", Text(), nullable=True),
        )


def downgrade() -> None:
    columns = {
        column["name"] for column in inspect(op.get_bind()).get_columns("procedure_documents")
    }
    if "security_detail" in columns:
        op.drop_column("procedure_documents", "security_detail")
    if "security_status" in columns:
        op.drop_column("procedure_documents", "security_status")
