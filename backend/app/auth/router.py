import hashlib
import secrets
from datetime import timedelta

from fastapi import APIRouter, Cookie, Depends, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, passwords, schemas
from ..api.dependencies import current_user, error
from ..database import get_db, settings, utcnow
from ..security import claims, token, verify_absent_password, verify_password
from ..services import audit

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class OkOut(BaseModel):
    ok: bool


class PasswordChangedOut(OkOut):
    reauthentication_required: bool


class PreferencesOut(BaseModel):
    theme: str
    theme_light: str
    theme_dark: str
    language: str | None


def issue_tokens(
    response: Response,
    user: models.User,
    db: Session,
    replaces: models.AuthSession | None = None,
) -> None:
    jti = secrets.token_urlsafe(32)
    session = models.AuthSession(
        user_id=user.id,
        refresh_jti_hash=hashlib.sha256(jti.encode()).hexdigest(),
        expires_at=utcnow() + timedelta(days=7),
    )
    db.add(session)
    db.flush()
    if replaces:
        replaces.revoked_at = utcnow()
        replaces.replaced_by_id = session.id
        replaces.last_used_at = utcnow()
    secure = settings.environment == "production"
    response.set_cookie(
        "access_token",
        token(user.id, "access", 15),
        httponly=True,
        samesite="lax",
        secure=secure,
        max_age=900,
    )
    response.set_cookie(
        "refresh_token",
        token(user.id, "refresh", 10080, jti),
        httponly=True,
        samesite="lax",
        secure=secure,
        max_age=604800,
    )
    response.set_cookie(
        "csrf_token",
        secrets.token_urlsafe(32),
        httponly=False,
        samesite="lax",
        secure=secure,
        max_age=604800,
    )


@router.post("/login", response_model=schemas.UserOut)
def login(
    body: schemas.LoginIn,
    response: Response,
    db: Session = Depends(get_db),
) -> models.User:
    user = db.scalar(select(models.User).where(models.User.email == body.email))
    # An account that may sign in and has a password: active, not the identity behind an
    # API key, not waiting for a link to choose one.
    usable = bool(
        user and user.is_active and not user.is_service and not user.password_hash.startswith("!")
    )
    if not usable:
        # The same work as a real check: the delay says nothing about the account.
        verify_absent_password(body.password)
    if not user or not usable or not verify_password(body.password, user.password_hash):
        error("invalid_credentials", "Identifiants incorrects", 401)
    issue_tokens(response, user, db)
    audit(
        db,
        user.organization_id,
        "login",
        "user",
        user.id,
        "Connexion utilisateur",
        user_id=user.id,
    )
    db.commit()
    return user


@router.post("/refresh", response_model=OkOut)
def refresh(
    response: Response,
    refresh_token: str | None = Cookie(None),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    try:
        payload = claims(refresh_token or "", "refresh")
        jti = str(payload["jti"])
        user = db.get(models.User, str(payload["sub"]))
    except Exception:
        error("unauthorized_action", "Session expirée", 401)
    session = db.scalar(
        select(models.AuthSession).where(
            models.AuthSession.refresh_jti_hash == hashlib.sha256(jti.encode()).hexdigest()
        )
    )
    if (
        not user
        or not user.is_active
        or not session
        or session.user_id != user.id
        or session.revoked_at
        or session.expires_at <= utcnow()
    ):
        error("unauthorized_action", "Session expirée ou révoquée", 401)
    issue_tokens(response, user, db, session)
    db.commit()
    return {"ok": True}


@router.post("/logout", response_model=OkOut)
def logout(
    response: Response,
    refresh_token: str | None = Cookie(None),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    session = None
    if refresh_token:
        try:
            jti = str(claims(refresh_token, "refresh")["jti"])
            session = db.scalar(
                select(models.AuthSession).where(
                    models.AuthSession.refresh_jti_hash == hashlib.sha256(jti.encode()).hexdigest()
                )
            )
        except Exception:
            session = None
        if session and not session.revoked_at:
            session.revoked_at = utcnow()
            db.commit()
    response.delete_cookie("access_token")
    response.delete_cookie("refresh_token")
    response.delete_cookie("csrf_token")
    return {"ok": True}


@router.get("/me", response_model=schemas.SessionUser)
def me(user: models.User = Depends(current_user)) -> dict:
    from ..permissions import PERMISSIONS, permissions_of

    granted = permissions_of(user)
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "role_name": user.role_name,
        "is_active": user.is_active,
        "must_change_password": user.must_change_password,
        "permissions": [key for key in PERMISSIONS if key in granted],
        **_preferences(user),
    }


def _preferences(user: models.User) -> dict[str, str | None]:
    return {
        "theme": user.theme,
        "theme_light": user.theme_light,
        "theme_dark": user.theme_dark,
        "language": user.language,
    }


@router.patch("/preferences", response_model=PreferencesOut)
def set_preferences(
    body: schemas.PreferencesIn,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, str | None]:
    """What a person chooses for their own screens. Not a right: nothing to journal."""
    for name, value in body.model_dump(exclude_none=True).items():
        setattr(user, name, value)
    db.commit()
    return _preferences(user)


@router.post("/password", response_model=PasswordChangedOut)
def change_password(
    body: schemas.PasswordChange,
    user: models.User = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    if not verify_password(body.current_password, user.password_hash):
        error("invalid_current_password", "Le mot de passe actuel est incorrect", 400)
    passwords.refuse_obvious(body.new_password, user)
    passwords.set_password(db, user, body.new_password, chosen_by_them=True)
    audit(
        db,
        user.organization_id,
        "password_changed",
        "user",
        user.id,
        "Mot de passe modifié et sessions révoquées",
        user_id=user.id,
    )
    db.commit()
    return {"ok": True, "reauthentication_required": True}
