"""add organization-level operational settings"""

from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"


def upgrade():
    if sa.inspect(op.get_bind()).has_table("organization_settings"):
        return
    op.create_table(
        "organization_settings",
        sa.Column(
            "organization_id",
            sa.String(),
            sa.ForeignKey("organizations.id"),
            nullable=False,
            unique=True,
        ),
        sa.Column("high_confidence_threshold", sa.Float(), nullable=False, server_default="0.9"),
        sa.Column("human_review_threshold", sa.Float(), nullable=False, server_default="0.7"),
        sa.Column("max_auto_replies_per_case", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("attachment_max_size_mb", sa.Integer(), nullable=False, server_default="15"),
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_organization_settings_organization_id", "organization_settings", ["organization_id"]
    )


def downgrade():
    op.drop_table("organization_settings")
