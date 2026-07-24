"""Scope readable case references to their organization.

Revision ID: 0026
Revises: 0025
"""

from alembic import op
from sqlalchemy import inspect

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def unique_constraints() -> dict[tuple[str, ...], str]:
    return {
        tuple(item["column_names"]): item["name"]
        for item in inspect(op.get_bind()).get_unique_constraints("cases")
        if item.get("name")
    }


def upgrade() -> None:
    constraints = unique_constraints()
    global_name = constraints.get(("external_reference",))
    if global_name:
        op.drop_constraint(global_name, "cases", type_="unique")
    if ("organization_id", "external_reference") not in constraints:
        op.create_unique_constraint(
            "uq_cases_organization_reference",
            "cases",
            ["organization_id", "external_reference"],
        )


def downgrade() -> None:
    constraints = unique_constraints()
    tenant_name = constraints.get(("organization_id", "external_reference"))
    if tenant_name:
        op.drop_constraint(tenant_name, "cases", type_="unique")
    if ("external_reference",) not in constraints:
        op.create_unique_constraint(
            "uq_cases_external_reference",
            "cases",
            ["external_reference"],
        )
