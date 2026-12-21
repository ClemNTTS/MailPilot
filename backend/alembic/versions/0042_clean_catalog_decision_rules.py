"""Drop the catalogue notes that made installed case types impossible to save.

The catalogue used to store its own notes (expected documents, demo scenarios…) inside
``decision_rules``. The editor only accepts the real decision keys, so saving such a
case type was refused. Nothing read those notes: they are removed, the rest is kept.

Revision ID: 0042
Revises: 0041
"""

import json

from alembic import op
import sqlalchemy as sa

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None

ALLOWED = {
    "minimum_completeness",
    "rule_outcomes",
    "warning_risk",
    "review_risk",
    "blocked_risk",
}


def cleaned(rules: object) -> dict | None:
    """The rules without the catalogue notes, or None when there is nothing to change."""
    if isinstance(rules, str):
        try:
            rules = json.loads(rules)
        except ValueError:
            return None
    if not isinstance(rules, dict) or set(rules) <= ALLOWED:
        return None
    return {key: value for key, value in rules.items() if key in ALLOWED}


def upgrade() -> None:
    case_types = sa.table(
        "case_types", sa.column("id", sa.String), sa.column("decision_rules", sa.JSON)
    )
    bind = op.get_bind()
    for row in bind.execute(sa.select(case_types.c.id, case_types.c.decision_rules)).all():
        rules = cleaned(row.decision_rules)
        if rules is not None:
            bind.execute(
                case_types.update().where(case_types.c.id == row.id).values(decision_rules=rules)
            )


def downgrade() -> None:
    # The removed notes were never read: there is nothing to restore.
    pass
