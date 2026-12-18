"""AI engine chosen per organization, and API keys.

Revision ID: 0036
Revises: 0035
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None

AI_COLUMNS = {
    "ai_provider": sa.String(40),
    "ai_base_url": sa.String(500),
    "ai_model": sa.String(200),
    "ai_api_key_encrypted": sa.Text(),
}


def _columns(table: str) -> set[str]:
    return {column["name"] for column in inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    existing = _columns("organization_settings")
    for name, kind in AI_COLUMNS.items():
        if name not in existing:
            op.add_column("organization_settings", sa.Column(name, kind))
    if "is_service" not in _columns("users"):
        op.add_column(
            "users",
            sa.Column("is_service", sa.Boolean(), nullable=False, server_default=sa.false()),
        )
    if inspect(op.get_bind()).has_table("api_keys"):
        return
    op.create_table(
        "api_keys",
        sa.Column("organization_id", sa.String(), nullable=False),
        sa.Column("service_user_id", sa.String(), nullable=False),
        sa.Column("created_by_id", sa.String()),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("prefix", sa.String(20), nullable=False),
        sa.Column("key_hash", sa.String(64), nullable=False),
        sa.Column("scope", sa.String(20), nullable=False),
        sa.Column("expires_at", sa.DateTime()),
        sa.Column("last_used_at", sa.DateTime()),
        sa.Column("revoked_at", sa.DateTime()),
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.ForeignKeyConstraint(["service_user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_api_keys_organization_id", "api_keys", ["organization_id"])
    op.create_index("ix_api_keys_service_user_id", "api_keys", ["service_user_id"])
    op.create_index("ix_api_keys_key_hash", "api_keys", ["key_hash"], unique=True)


def downgrade() -> None:
    if inspect(op.get_bind()).has_table("api_keys"):
        op.drop_table("api_keys")
    if "is_service" in _columns("users"):
        op.drop_column("users", "is_service")
    existing = _columns("organization_settings")
    for name in AI_COLUMNS:
        if name in existing:
            op.drop_column("organization_settings", name)
