"""Add immutable case type version families.

Revision ID: 0009
Revises: 0008
"""

from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("case_types")}
    if "family_id" not in columns:
        op.add_column("case_types", sa.Column("family_id", sa.String(), nullable=True))
    if "previous_version_id" not in columns:
        op.add_column("case_types", sa.Column("previous_version_id", sa.String(), nullable=True))
    if "status" not in columns:
        op.add_column(
            "case_types",
            sa.Column("status", sa.String(length=30), nullable=False, server_default="draft"),
        )
    if "published_at" not in columns:
        op.add_column("case_types", sa.Column("published_at", sa.DateTime(), nullable=True))
    inspector = sa.inspect(op.get_bind())
    if "fk_case_types_previous_version" not in {
        item.get("name") for item in inspector.get_foreign_keys("case_types")
    }:
        op.create_foreign_key(
            "fk_case_types_previous_version",
            "case_types",
            "case_types",
            ["previous_version_id"],
            ["id"],
        )
    op.execute(
        "UPDATE case_types SET family_id=id, status=CASE WHEN is_active THEN 'published' ELSE 'draft' END, published_at=CASE WHEN is_active THEN updated_at ELSE NULL END WHERE family_id IS NULL"
    )
    if next(
        column for column in inspector.get_columns("case_types") if column["name"] == "family_id"
    )["nullable"]:
        op.alter_column("case_types", "family_id", nullable=False)
    if "ix_case_types_family_id" not in {
        index["name"] for index in inspector.get_indexes("case_types")
    }:
        op.create_index("ix_case_types_family_id", "case_types", ["family_id"])
    if "uq_case_types_family_version" not in {
        item.get("name") for item in inspector.get_unique_constraints("case_types")
    }:
        op.create_unique_constraint(
            "uq_case_types_family_version", "case_types", ["family_id", "version"]
        )


def downgrade() -> None:
    # A database built from the models (0001) names its constraints itself: only the
    # ones this migration created are removed, and only if they are there.
    op.execute("ALTER TABLE case_types DROP CONSTRAINT IF EXISTS uq_case_types_family_version")
    op.execute("DROP INDEX IF EXISTS ix_case_types_family_id")
    op.execute("ALTER TABLE case_types DROP CONSTRAINT IF EXISTS fk_case_types_previous_version")
    op.drop_column("case_types", "published_at")
    op.drop_column("case_types", "status")
    op.drop_column("case_types", "previous_version_id")
    op.drop_column("case_types", "family_id")
