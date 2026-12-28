"""The application's own sending account.

Eight columns on ``organization_settings``: the SMTP server, how to sign in to it, and the
address the application writes from, and when a trial message last proved it works. All empty until an administrator fills them in the
settings; the password is stored encrypted, like the mailboxes' ones.

Going back drops the columns: the account has to be typed again after an upgrade.

Revision ID: 0049
Revises: 0048
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None

COLUMNS = (
    ("sender_host", sa.String(253)),
    ("sender_port", sa.Integer()),
    ("sender_security", sa.String(20)),
    ("sender_username", sa.String(320)),
    ("sender_password_encrypted", sa.Text()),
    ("sender_from_address", sa.String(320)),
    ("sender_from_name", sa.String(120)),
    ("sender_verified_at", sa.DateTime()),
)


def present() -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns("organization_settings")}


def upgrade() -> None:
    there = present()
    for name, kind in COLUMNS:
        if name not in there:
            op.add_column("organization_settings", sa.Column(name, kind, nullable=True))


def downgrade() -> None:
    there = present()
    for name, _ in reversed(COLUMNS):
        if name in there:
            op.drop_column("organization_settings", name)
