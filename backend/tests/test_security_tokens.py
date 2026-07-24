import jwt
import pytest

from app.security import claims, decode, token


def test_refresh_token_carries_rotatable_session_identifier():
    value = token("user-1", "refresh", 5, "session-jti")
    payload = claims(value, "refresh")
    assert payload["sub"] == "user-1" and payload["jti"] == "session-jti"
    assert decode(value, "refresh") == "user-1"
    with pytest.raises(jwt.InvalidTokenError):
        claims(value, "access")
