"""Indexes for the lists and the dashboard, now counted by the database.

Measured on 50,000 cases (docs/performance.md): the journal and the case list read an
organisation's rows by date, the history of an incident reads the journal by item, and
the decisions to take join their case.

Revision ID: 0047
Revises: 0046
"""

from alembic import op
from sqlalchemy import inspect

revision = "0047"
down_revision = "0046"
branch_labels = None
depends_on = None

INDEXES = (
    ("ix_cases_organization_created", "cases", ["organization_id", "created_at"]),
    ("ix_cases_organization_status", "cases", ["organization_id", "status"]),
    ("ix_audit_events_organization_created", "audit_events", ["organization_id", "created_at"]),
    ("ix_audit_events_entity", "audit_events", ["entity_type", "entity_id"]),
    ("ix_human_reviews_case_id", "human_reviews", ["case_id"]),
    ("ix_human_reviews_status", "human_reviews", ["status"]),
)


def existing(table: str) -> set[str]:
    return {index["name"] for index in inspect(op.get_bind()).get_indexes(table)}


def upgrade() -> None:
    # A new installation gets its tables from the models in 0001, indexes included.
    for name, table, columns in INDEXES:
        if name not in existing(table):
            op.create_index(name, table, columns)


def downgrade() -> None:
    for name, table, _columns in reversed(INDEXES):
        if name in existing(table):
            op.drop_index(name, table_name=table)
