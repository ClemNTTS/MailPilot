"""Add isolated sandbox run history.

Revision ID: 0027
Revises: 0026
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if inspect(op.get_bind()).has_table("sandbox_runs"):
        return
    op.create_table(
        "sandbox_runs",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("created_by", sa.String(), nullable=False),
        sa.Column("case_type_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("service_mode", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("input_snapshot", sa.JSON(), nullable=False),
        sa.Column("result_snapshot", sa.JSON(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["case_type_id"], ["case_types.id"]),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sandbox_runs_organization_id", "sandbox_runs", ["organization_id"])
    op.create_index("ix_sandbox_runs_created_by", "sandbox_runs", ["created_by"])
    op.create_index("ix_sandbox_runs_case_type_id", "sandbox_runs", ["case_type_id"])


def downgrade() -> None:
    op.drop_index("ix_sandbox_runs_case_type_id", table_name="sandbox_runs")
    op.drop_index("ix_sandbox_runs_created_by", table_name="sandbox_runs")
    op.drop_index("ix_sandbox_runs_organization_id", table_name="sandbox_runs")
    op.drop_table("sandbox_runs")
