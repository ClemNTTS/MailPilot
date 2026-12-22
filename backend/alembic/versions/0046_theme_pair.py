"""A colour for light and one for dark, apart from the mode.

``users.theme`` becomes the mode alone (system, light, dark). The colour worn in light and
the one worn in dark are kept apart, so that following the system keeps both choices. A
colour theme stored in ``theme`` moves to its side, and the mode becomes that side.

Going back puts the colour of the current mode back in ``theme``; a mode of « system »
stays « system » and the two colours are lost.

Revision ID: 0046
Revises: 0045
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None

LIGHT = (
    "theme-ocean",
    "theme-forest",
    "theme-coral",
    "theme-lavender",
    "theme-amber",
    "theme-peony",
)
DARK = ("theme-midnight", "theme-aurora", "theme-emerald", "theme-ember")

users = sa.table(
    "users",
    sa.column("theme", sa.String),
    sa.column("theme_light", sa.String),
    sa.column("theme_dark", sa.String),
)


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("users")}
    for name, default in (("theme_light", "light"), ("theme_dark", "dark")):
        if name not in columns:
            op.add_column(
                "users", sa.Column(name, sa.String(30), nullable=False, server_default=default)
            )
    op.execute(
        users.update()
        .where(users.c.theme.in_(LIGHT))
        .values(theme_light=users.c.theme, theme="light")
    )
    op.execute(
        users.update().where(users.c.theme.in_(DARK)).values(theme_dark=users.c.theme, theme="dark")
    )


def downgrade() -> None:
    op.execute(users.update().where(users.c.theme == "light").values(theme=users.c.theme_light))
    op.execute(users.update().where(users.c.theme == "dark").values(theme=users.c.theme_dark))
    op.drop_column("users", "theme_dark")
    op.drop_column("users", "theme_light")
