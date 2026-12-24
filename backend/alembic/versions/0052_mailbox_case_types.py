"""Several case types on one mailbox.

``mailboxes.additional_case_type_ids`` lists the case types a mailbox may open besides its
first one (``case_type_id``, kept as it is), and ``mailboxes.routing_threshold`` how sure
the choice between them has to be. ``cases.type_choice`` says where a case stands: its type
is still to be chosen by a person, was chosen by the AI engine, or by a person.

Empty for every mailbox and case so far: one type per mailbox, as before.

Going back drops the three columns: each mailbox keeps its first case type, and each case
the type it has at that moment.

Revision ID: 0052
Revises: 0051
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None

COLUMNS = (
    ("mailboxes", "additional_case_type_ids", sa.JSON()),
    ("mailboxes", "routing_threshold", sa.Float()),
    ("cases", "type_choice", sa.String(20)),
)


def present(table: str) -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    for table, name, kind in COLUMNS:
        if name not in present(table):
            op.add_column(table, sa.Column(name, kind, nullable=True))


def downgrade() -> None:
    for table, name, _ in reversed(COLUMNS):
        if name in present(table):
            op.drop_column(table, name)
