from datetime import datetime, timedelta, timezone
import jwt
from argon2 import PasswordHasher
from cryptography.fernet import Fernet
from .database import settings

passwords = PasswordHasher()


def hash_password(value: str) -> str:
    return passwords.hash(value)


def verify_password(value: str, digest: str) -> bool:
    try:
        return passwords.verify(digest, value)
    except Exception:
        return False


_absent: list[str] = []


def verify_absent_password(value: str) -> None:
    """Spend the time a real check takes, for an account that has no password to check:
    how long the answer takes must not say whether the account exists."""
    if not _absent:
        _absent.append(passwords.hash("no account has this password"))
    verify_password(value, _absent[0])


def token(user_id: str, token_type: str, minutes: int, jti: str | None = None) -> str:
    payload = {
        "sub": user_id,
        "type": token_type,
        # To the fraction of a second: a token written before the sessions of its account
        # were closed is told from one written after.
        "iat": datetime.now(timezone.utc).timestamp(),
        "exp": datetime.now(timezone.utc) + timedelta(minutes=minutes),
    }
    if jti:
        payload["jti"] = jti
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


def claims(value: str, expected: str) -> dict:
    data = jwt.decode(value, settings.secret_key, algorithms=["HS256"])
    if data.get("type") != expected:
        raise jwt.InvalidTokenError("wrong token type")
    return data


def decode(value: str, expected: str) -> str:
    return str(claims(value, expected)["sub"])


def cipher() -> Fernet:
    if not settings.fernet_key:
        raise RuntimeError("FERNET_KEY is required to store mailbox credentials")
    return Fernet(settings.fernet_key.encode())
