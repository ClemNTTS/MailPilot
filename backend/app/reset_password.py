"""Give an account a new password from the server: ``python -m app.reset_password EMAIL``.

MailPilot sends no "forgot password" e-mail: it may have no outgoing mail at all. Who
can run a command on the server already owns the installation, so this is the way back
in when the only administrator has lost their password.
"""

# ruff: noqa: E402
from .first_boot import reload_with_secrets

if __name__ == "__main__":
    # Before the settings are read: see reload_with_secrets.
    reload_with_secrets("app.reset_password")

import secrets
import sys

from sqlalchemy import select, update

from . import models
from .database import SessionLocal, utcnow
from .security import hash_password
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
        user.password_hash = hash_password(password)
        user.is_active = True
        db.execute(
            update(models.AuthSession)
            .where(models.AuthSession.user_id == user.id, models.AuthSession.revoked_at.is_(None))
            .values(revoked_at=utcnow())
        )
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
