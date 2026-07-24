"""Version response templates and decision rules with case types.

Revision ID: 0016
Revises: 0015
"""

from alembic import op
import sqlalchemy as sa

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("case_types")}
    if "response_templates" not in columns:
        op.add_column(
            "case_types",
            sa.Column(
                "response_templates",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'{}'"),
            ),
        )
    if "decision_rules" not in columns:
        op.add_column(
            "case_types",
            sa.Column(
                "decision_rules",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'{}'"),
            ),
        )


def downgrade() -> None:
    op.drop_column("case_types", "decision_rules")
    op.drop_column("case_types", "response_templates")
