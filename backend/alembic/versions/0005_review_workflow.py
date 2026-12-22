"""Add review assignment and locking.

Revision ID: 0005
Revises: 0004
"""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("human_reviews")}
    if "assigned_at" not in columns:
        op.add_column("human_reviews", sa.Column("assigned_at", sa.DateTime(), nullable=True))
    if "locked_by" not in columns:
        op.add_column("human_reviews", sa.Column("locked_by", sa.String(), nullable=True))
    if "locked_at" not in columns:
        op.add_column("human_reviews", sa.Column("locked_at", sa.DateTime(), nullable=True))
    if "due_at" not in columns:
        op.add_column("human_reviews", sa.Column("due_at", sa.DateTime(), nullable=True))
    if "fk_human_reviews_locked_by_users" not in {
        item.get("name") for item in inspector.get_foreign_keys("human_reviews")
    }:
        op.create_foreign_key(
            "fk_human_reviews_locked_by_users", "human_reviews", "users", ["locked_by"], ["id"]
        )


def downgrade() -> None:
    # A database built from the models (0001) names its constraints itself: only the
    # ones this migration created are removed, and only if they are there.
    op.execute("ALTER TABLE human_reviews DROP CONSTRAINT IF EXISTS fk_human_reviews_locked_by_users")
    op.drop_column("human_reviews", "due_at")
    op.drop_column("human_reviews", "locked_at")
    op.drop_column("human_reviews", "locked_by")
    op.drop_column("human_reviews", "assigned_at")
