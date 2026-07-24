"""Add configurable OCR, retention and automatic responses.

Revision ID: 0012
Revises: 0011
"""

from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {
        column["name"] for column in sa.inspect(op.get_bind()).get_columns("organization_settings")
    }
    additions = [
        (
            "automatic_responses_enabled",
            sa.Column(
                "automatic_responses_enabled",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        ),
        (
            "ocr_enabled",
            sa.Column("ocr_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        ),
        (
            "ocr_languages",
            sa.Column(
                "ocr_languages", sa.String(length=80), nullable=False, server_default="fra+eng"
            ),
        ),
        (
            "retention_days",
            sa.Column("retention_days", sa.Integer(), nullable=False, server_default="365"),
        ),
    ]
    for name, column in additions:
        if name not in columns:
            op.add_column("organization_settings", column)


def downgrade() -> None:
    columns = {
        column["name"] for column in sa.inspect(op.get_bind()).get_columns("organization_settings")
    }
    for name in ["retention_days", "ocr_languages", "ocr_enabled", "automatic_responses_enabled"]:
        if name in columns:
            op.drop_column("organization_settings", name)
