"""Complete the minimum core entities required by the product brief.

Revision ID: 0025
Revises: 0024
"""

from alembic import op
from sqlalchemy import Column, DateTime, JSON, String, Text, inspect

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def add_if_missing(table: str, column: Column) -> None:
    columns = {item["name"] for item in inspect(op.get_bind()).get_columns(table)}
    if column.name not in columns:
        op.add_column(table, column)


def upgrade() -> None:
    add_if_missing("cases", Column("sender_name", String(300), nullable=True))
    add_if_missing(
        "email_messages",
        Column("cc", JSON(), nullable=False, server_default="[]"),
    )
    add_if_missing("email_messages", Column("body_html", Text(), nullable=True))
    add_if_missing(
        "extracted_field_values",
        Column("corrected_at", DateTime(), nullable=True),
    )
    add_if_missing(
        "validation_results",
        Column("procedure_chunk_ids", JSON(), nullable=False, server_default="[]"),
    )
    add_if_missing(
        "procedure_documents",
        Column("description", Text(), nullable=False, server_default=""),
    )
    add_if_missing(
        "procedure_documents",
        Column("mime_type", String(150), nullable=True),
    )
    add_if_missing(
        "document_templates",
        Column("description", Text(), nullable=False, server_default=""),
    )


def downgrade() -> None:
    targets = {
        "document_templates": ["description"],
        "procedure_documents": ["mime_type", "description"],
        "validation_results": ["procedure_chunk_ids"],
        "extracted_field_values": ["corrected_at"],
        "email_messages": ["body_html", "cc"],
        "cases": ["sender_name"],
    }
    for table, names in targets.items():
        existing = {item["name"] for item in inspect(op.get_bind()).get_columns(table)}
        for name in names:
            if name in existing:
                op.drop_column(table, name)
