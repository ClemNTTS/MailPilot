"""External data integrations.

Revision ID: 0033
Revises: 0032
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if inspect(op.get_bind()).has_table("integration_mappings"):
        return
    op.create_table(
        "integration_mappings",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("case_type_id", sa.String()),
        sa.Column("family_id", sa.String(100), nullable=False),
        sa.Column("previous_version_id", sa.String()),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("target_system", sa.String(60), nullable=False),
        sa.Column("field_mapping", sa.JSON(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("published_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["case_type_id"], ["case_types.id"]),
        sa.ForeignKeyConstraint(["previous_version_id"], ["integration_mappings.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("family_id", "version"),
    )
    op.create_table(
        "integration_connectors",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("mapping_id", sa.String()),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("connector_type", sa.String(30), nullable=False),
        sa.Column("endpoint_url", sa.String(2000), nullable=False),
        sa.Column("event_types", sa.JSON(), nullable=False),
        sa.Column("encrypted_secret", sa.Text()),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("last_delivery_at", sa.DateTime()),
        sa.Column("last_delivery_error", sa.Text()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["mapping_id"], ["integration_mappings.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "integration_deliveries",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("connector_id", sa.String(), nullable=False),
        sa.Column("case_id", sa.String()),
        sa.Column("event_type", sa.String(100), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(30), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("response_status", sa.Integer()),
        sa.Column("response_body", sa.Text()),
        sa.Column("error", sa.Text()),
        sa.Column("delivered_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["connector_id"], ["integration_connectors.id"]),
        sa.ForeignKeyConstraint(["case_id"], ["cases.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    for table, columns in (
        ("integration_mappings", ("organization_id", "case_type_id", "family_id")),
        ("integration_connectors", ("organization_id",)),
        ("integration_deliveries", ("organization_id", "connector_id", "case_id", "event_type")),
    ):
        for column in columns:
            op.create_index(f"ix_{table}_{column}", table, [column])


def downgrade() -> None:
    op.drop_table("integration_deliveries")
    op.drop_table("integration_connectors")
    op.drop_table("integration_mappings")
