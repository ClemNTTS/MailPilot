"""Give an account a new password from the server: ``python -m app.reset_password EMAIL``.

The "forgot password" e-mail needs the application's sending account, and an installation
may have none. Who can run a command on the server already owns the installation, so this
is the way back in when the only administrator has lost their password. The password
printed is provisional: it has to be changed at the first sign-in.
"""

# ruff: noqa: E402
from .first_boot import reload_with_secrets

if __name__ == "__main__":
    # Before the settings are read: see reload_with_secrets.
    reload_with_secrets("app.reset_password")

import secrets
import sys

from sqlalchemy import select

from . import models, passwords
from .database import SessionLocal
from .services import audit


def reset(email: str) -> str | None:
    """Set a generated password, close the open sessions; None when no such account."""
    with SessionLocal() as db:
        user = db.scalar(
            select(models.User).where(
                models.User.email == email.strip().lower(), models.User.is_service.is_(False)
            )
        )
        if user is None:
            return None
        password = secrets.token_urlsafe(18)
        # A password read on a terminal is provisional: its owner chooses their own.
        # Sessions and links still waiting are closed with the old one.
        passwords.set_password(db, user, password, chosen_by_them=False)
        user.is_active = True
        audit(
            db,
            user.organization_id,
            "password_reset_from_server",
            "user",
            user.id,
            "Mot de passe réinitialisé depuis le serveur",
            user_id=user.id,
        )
        db.commit()
        return password


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("Usage : python -m app.reset_password ADRESSE_E-MAIL", file=sys.stderr)
        return 2
    password = reset(argv[0])
    if password is None:
        print(f"Aucun compte ne porte l’adresse {argv[0]}.", file=sys.stderr)
        return 1
    print(f"Nouveau mot de passe de {argv[0].strip().lower()} : {password}")
    print("Les sessions ouvertes sont fermées. Changez ce mot de passe après connexion.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
