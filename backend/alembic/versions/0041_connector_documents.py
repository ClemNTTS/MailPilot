"""Connectors that send a generated document, optionally for one case type.

Existing connectors keep sending the case data: ``payload_kind`` defaults to "case".

Revision ID: 0041
Revises: 0040
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None

CONNECTORS = "integration_connectors"
DELIVERIES = "integration_deliveries"
TEMPLATE_KEY = "fk_integration_connectors_template_id"
DOCUMENT_KEY = "fk_integration_deliveries_generated_document_id"


def _foreign_keys(table: str) -> set[str | None]:
    return {key["name"] for key in inspect(op.get_bind()).get_foreign_keys(table)}


def _columns(table: str) -> set[str]:
    return {column["name"] for column in inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    connectors = _columns(CONNECTORS)
    with op.batch_alter_table(CONNECTORS) as batch:
        if "payload_kind" not in connectors:
            batch.add_column(
                sa.Column("payload_kind", sa.String(20), nullable=False, server_default="case")
            )
        if "template_id" not in connectors:
            batch.add_column(sa.Column("template_id", sa.String(), nullable=True))
            batch.create_foreign_key(TEMPLATE_KEY, "document_templates", ["template_id"], ["id"])
        if "case_type_family" not in connectors:
            batch.add_column(sa.Column("case_type_family", sa.String(100), nullable=True))
    if "generated_document_id" not in _columns(DELIVERIES):
        with op.batch_alter_table(DELIVERIES) as batch:
            batch.add_column(sa.Column("generated_document_id", sa.String(), nullable=True))
            batch.create_foreign_key(
                DOCUMENT_KEY, "generated_documents", ["generated_document_id"], ["id"]
            )


def downgrade() -> None:
    if "generated_document_id" in _columns(DELIVERIES):
        with op.batch_alter_table(DELIVERIES) as batch:
            # A database built from the models names this key itself; it goes with the column.
            if DOCUMENT_KEY in _foreign_keys(DELIVERIES):
                batch.drop_constraint(DOCUMENT_KEY, type_="foreignkey")
            batch.drop_column("generated_document_id")
    connectors = _columns(CONNECTORS)
    with op.batch_alter_table(CONNECTORS) as batch:
        if "case_type_family" in connectors:
            batch.drop_column("case_type_family")
        if "template_id" in connectors:
            if TEMPLATE_KEY in _foreign_keys(CONNECTORS):
                batch.drop_constraint(TEMPLATE_KEY, type_="foreignkey")
            batch.drop_column("template_id")
        if "payload_kind" in connectors:
            batch.drop_column("payload_kind")
