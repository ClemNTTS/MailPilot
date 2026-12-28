"""The examples' inbox is marked, no longer recognised by its name.

``mailboxes.is_example`` says which inbox the application made for the examples. The
fixed rules that read the examples without an AI engine follow that mark: a real mailbox
that happens to carry the name is no longer read by them. The inboxes the loader made
take the mark: they carry the reserved name and its two server names, which no real
mailbox has (``imap.invalid`` never resolves). A real mailbox of that name keeps it and
stays an ordinary mailbox.

Going back drops the column; the name alone tells the examples' inbox again.

Revision ID: 0048
Revises: 0047
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0048"
down_revision = "0047"
branch_labels = None
depends_on = None

NAME = "Démonstration Mailpit"

mailboxes = sa.table(
    "mailboxes",
    sa.column("name", sa.String),
    sa.column("host", sa.String),
    sa.column("smtp_host", sa.String),
    sa.column("is_example", sa.Boolean),
)


def has_column() -> bool:
    return "is_example" in {c["name"] for c in inspect(op.get_bind()).get_columns("mailboxes")}


def upgrade() -> None:
    if not has_column():
        op.add_column(
            "mailboxes",
            sa.Column("is_example", sa.Boolean(), nullable=False, server_default=sa.false()),
        )
    op.execute(
        mailboxes.update()
        .where(
            mailboxes.c.name == NAME,
            mailboxes.c.host == "imap.invalid",
            mailboxes.c.smtp_host == "mailpit",
        )
        .values(is_example=True)
    )


def downgrade() -> None:
    if has_column():
        op.drop_column("mailboxes", "is_example")
