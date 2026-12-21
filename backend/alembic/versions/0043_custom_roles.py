"""Roles an organization defines itself, and a role of their own for read-only API keys.

The four shipped roles stay in the code. ``users.role`` keeps holding a role key, so
existing accounts are untouched. A read-only key used to borrow the reader's role; the
reader can no longer download or export, a key still can: it gets ``api_read``.

Going back gives every account carrying a custom role the reader's role, the least
privileged one, before the table is dropped.

Revision ID: 0043
Revises: 0042
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None

SHIPPED = ("admin", "operator", "reviewer", "viewer")


def upgrade() -> None:
    if "roles" not in inspect(op.get_bind()).get_table_names():
        op.create_table(
            "roles",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column(
                "organization_id",
                sa.String(36),
                sa.ForeignKey("organizations.id"),
                nullable=False,
            ),
            sa.Column("key", sa.String(30), nullable=False),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("description", sa.String(300), nullable=False, server_default=""),
            sa.Column("permissions", sa.JSON(), nullable=False),
            sa.UniqueConstraint("organization_id", "key", name="uq_roles_org_key"),
        )
        op.create_index("ix_roles_organization_id", "roles", ["organization_id"])
    op.execute(
        sa.text(
            "UPDATE users SET role = 'api_read' WHERE is_service = true AND role = 'viewer'"
        )
    )


def downgrade() -> None:
    op.execute(sa.text("UPDATE users SET role = 'viewer' WHERE role = 'api_read'"))
    users = sa.table("users", sa.column("role", sa.String))
    op.execute(users.update().where(users.c.role.notin_(SHIPPED)).values(role="viewer"))
    op.drop_index("ix_roles_organization_id", table_name="roles")
    op.drop_table("roles")
