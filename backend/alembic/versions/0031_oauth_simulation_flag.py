"""Mark deterministic OAuth connections.

Revision ID: 0031
Revises: 0030
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("oauth_connections")}
    if "is_simulated" not in columns:
        op.add_column(
            "oauth_connections",
            sa.Column(
                "is_simulated",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        )


def downgrade() -> None:
    op.drop_column("oauth_connections", "is_simulated")
