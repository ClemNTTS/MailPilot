"""Persist the current pipeline step and business completion timestamp.

Revision ID: 0020
Revises: 0019
"""

from alembic import op
from sqlalchemy import Column, DateTime, String, inspect

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("cases")}
    if "current_step" not in columns:
        op.add_column("cases", Column("current_step", String(80), nullable=True))
    if "completed_at" not in columns:
        op.add_column("cases", Column("completed_at", DateTime(), nullable=True))


def downgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("cases")}
    if "completed_at" in columns:
        op.drop_column("cases", "completed_at")
    if "current_step" in columns:
        op.drop_column("cases", "current_step")
