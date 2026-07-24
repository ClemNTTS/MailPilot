"""Complete field source configuration and extraction evidence.

Revision ID: 0019
Revises: 0018
"""

from alembic import op
from sqlalchemy import Boolean, Column, inspect
from sqlalchemy.dialects.postgresql import JSONB

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    field_columns = {column["name"] for column in inspect(bind).get_columns("field_definitions")}
    if "allowed_document_types" not in field_columns:
        op.add_column(
            "field_definitions",
            Column("allowed_document_types", JSONB(), nullable=False, server_default="[]"),
        )
    if "is_active" not in field_columns:
        op.add_column(
            "field_definitions",
            Column("is_active", Boolean(), nullable=False, server_default="true"),
        )
    value_columns = {
        column["name"] for column in inspect(bind).get_columns("extracted_field_values")
    }
    if "source_coordinates" not in value_columns:
        op.add_column(
            "extracted_field_values",
            Column("source_coordinates", JSONB(), nullable=True),
        )


def downgrade() -> None:
    bind = op.get_bind()
    value_columns = {
        column["name"] for column in inspect(bind).get_columns("extracted_field_values")
    }
    if "source_coordinates" in value_columns:
        op.drop_column("extracted_field_values", "source_coordinates")
    field_columns = {column["name"] for column in inspect(bind).get_columns("field_definitions")}
    if "is_active" in field_columns:
        op.drop_column("field_definitions", "is_active")
    if "allowed_document_types" in field_columns:
        op.drop_column("field_definitions", "allowed_document_types")
