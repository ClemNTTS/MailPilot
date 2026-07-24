"""Add operational exception center entities.

Revision ID: 0029
Revises: 0028
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if inspect(op.get_bind()).has_table("operational_exceptions"):
        return
    op.create_table(
        "operational_exceptions",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("case_id", sa.String()),
        sa.Column("exception_type", sa.String(length=60), nullable=False),
        sa.Column("source_key", sa.String(length=180), nullable=False),
        sa.Column("cause", sa.Text(), nullable=False),
        sa.Column("risk_level", sa.String(length=20), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("recommended_actions", sa.JSON(), nullable=False),
        sa.Column("pipeline_step", sa.String(length=80)),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column("priority", sa.String(length=20), nullable=False),
        sa.Column("assigned_to", sa.String()),
        sa.Column("locked_by", sa.String()),
        sa.Column("locked_at", sa.DateTime()),
        sa.Column("sla_due_at", sa.DateTime()),
        sa.Column("resolution", sa.Text()),
        sa.Column("resolved_by", sa.String()),
        sa.Column("resolved_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["assigned_to"], ["users.id"]),
        sa.ForeignKeyConstraint(["case_id"], ["cases.id"]),
        sa.ForeignKeyConstraint(["locked_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["resolved_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "source_key"),
    )
    for column in (
        "organization_id",
        "case_id",
        "exception_type",
        "status",
        "priority",
        "assigned_to",
        "sla_due_at",
    ):
        op.create_index(
            f"ix_operational_exceptions_{column}",
            "operational_exceptions",
            [column],
        )
    op.create_table(
        "exception_comments",
        sa.Column("exception_id", sa.String(), nullable=False),
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["exception_id"], ["operational_exceptions.id"]),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_exception_comments_exception_id", "exception_comments", ["exception_id"])
    op.create_index(
        "ix_exception_comments_organization_id", "exception_comments", ["organization_id"]
    )
    op.create_table(
        "exception_saved_views",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("user_id", sa.String(), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("filters", sa.JSON(), nullable=False),
        sa.Column("sort_by", sa.String(length=40), nullable=False),
        sa.Column("sort_direction", sa.String(length=4), nullable=False),
        sa.Column("is_shared", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_exception_saved_views_organization_id",
        "exception_saved_views",
        ["organization_id"],
    )
    op.create_index("ix_exception_saved_views_user_id", "exception_saved_views", ["user_id"])


def downgrade() -> None:
    op.drop_table("exception_saved_views")
    op.drop_table("exception_comments")
    op.drop_table("operational_exceptions")
