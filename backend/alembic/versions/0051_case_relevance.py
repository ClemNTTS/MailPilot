"""Whether a case was judged to be about its case type.

``cases.relevance`` is empty for every case so far. ``off_topic`` is written when the first
e-mail of a conversation holds too few of the expected fields; ``confirmed`` when a person
says the message is a real request after all, which the automatic judgement then leaves
alone.

Going back drops the column: off-topic cases keep their status, and are judged again at
their next e-mail.

Revision ID: 0051
Revises: 0050
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None


def present() -> bool:
    return "relevance" in {c["name"] for c in inspect(op.get_bind()).get_columns("cases")}


def upgrade() -> None:
    if not present():
        op.add_column("cases", sa.Column("relevance", sa.String(20), nullable=True))


def downgrade() -> None:
    if present():
        op.drop_column("cases", "relevance")
