"""Add persisted pipeline executions and steps.

Revision ID: 0007
Revises: 0006
"""

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("pipeline_executions"):
        op.create_table(
            "pipeline_executions",
            sa.Column("case_id", sa.String(), nullable=False),
            sa.Column("status", sa.String(length=30), nullable=False),
            sa.Column("trigger", sa.String(length=30), nullable=False),
            sa.Column("requested_by", sa.String(), nullable=True),
            sa.Column("requested_steps", sa.JSON(), nullable=False),
            sa.Column("correlation_id", sa.String(length=100), nullable=True),
            sa.Column("started_at", sa.DateTime(), nullable=True),
            sa.Column("finished_at", sa.DateTime(), nullable=True),
            sa.Column("error", sa.Text(), nullable=True),
            sa.Column("id", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["case_id"], ["cases.id"]),
            sa.ForeignKeyConstraint(["requested_by"], ["users.id"]),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_pipeline_executions_case_id", "pipeline_executions", ["case_id"])
    if not inspector.has_table("pipeline_steps"):
        op.create_table(
            "pipeline_steps",
            sa.Column("execution_id", sa.String(), nullable=False),
            sa.Column("case_id", sa.String(), nullable=False),
            sa.Column("name", sa.String(length=80), nullable=False),
            sa.Column("status", sa.String(length=30), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False),
            sa.Column("idempotency_key", sa.String(length=180), nullable=False),
            sa.Column("started_at", sa.DateTime(), nullable=True),
            sa.Column("finished_at", sa.DateTime(), nullable=True),
            sa.Column("error", sa.Text(), nullable=True),
            sa.Column("metrics", sa.JSON(), nullable=False),
            sa.Column("ai_cost", sa.Float(), nullable=False),
            sa.Column("id", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(["case_id"], ["cases.id"]),
            sa.ForeignKeyConstraint(["execution_id"], ["pipeline_executions.id"]),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("idempotency_key"),
        )
        op.create_index("ix_pipeline_steps_execution_id", "pipeline_steps", ["execution_id"])
        op.create_index("ix_pipeline_steps_case_id", "pipeline_steps", ["case_id"])


def downgrade() -> None:
    op.drop_index("ix_pipeline_steps_case_id", table_name="pipeline_steps")
    op.drop_index("ix_pipeline_steps_execution_id", table_name="pipeline_steps")
    op.drop_table("pipeline_steps")
    op.drop_index("ix_pipeline_executions_case_id", table_name="pipeline_executions")
    op.drop_table("pipeline_executions")
