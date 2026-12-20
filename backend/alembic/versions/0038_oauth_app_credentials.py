"""Google and Microsoft sign-in applications saved from the settings screen.

Revision ID: 0038
Revises: 0037
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None

TABLE = "oauth_app_credentials"


def _exists() -> bool:
    return TABLE in inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _exists():
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "organization_id",
            sa.String(36),
            sa.ForeignKey("organizations.id"),
            nullable=False,
            index=True,
        ),
        sa.Column("provider", sa.String(30), nullable=False),
        sa.Column("client_id", sa.String(300), nullable=False),
        sa.Column("encrypted_client_secret", sa.Text(), nullable=False),
        sa.Column("tenant", sa.String(100), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("organization_id", "provider", name="uq_oauth_app_org_provider"),
    )


def downgrade() -> None:
    if _exists():
        op.drop_table(TABLE)
