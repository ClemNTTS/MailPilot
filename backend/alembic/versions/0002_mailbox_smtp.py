"""add dedicated SMTP settings to mailboxes"""

from alembic import op
from sqlalchemy import Column, Integer, String, inspect

revision = "0002"
down_revision = "0001"


def upgrade():
    existing = {column["name"] for column in inspect(op.get_bind()).get_columns("mailboxes")}
    if "smtp_host" not in existing:
        op.add_column("mailboxes", Column("smtp_host", String(250), nullable=True))
    if "smtp_port" not in existing:
        op.add_column(
            "mailboxes", Column("smtp_port", Integer(), nullable=False, server_default="465")
        )


def downgrade():
    op.drop_column("mailboxes", "smtp_port")
    op.drop_column("mailboxes", "smtp_host")
