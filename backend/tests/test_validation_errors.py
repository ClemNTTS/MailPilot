"""A refused request says where and why, never what was typed."""

from fastapi.testclient import TestClient

from app.main import app

TYPED = "mot-de-passe-tapé-9f3b"


def test_a_validation_error_never_sends_the_typed_value_back() -> None:
    """What was typed may be a password: the answer, kept by proxies and shown by
    consoles, must not carry it."""
    api = TestClient(app, cookies={"csrf_token": "t"}, headers={"x-csrf-token": "t"})

    answer = api.post("/api/v1/auth/login", json={"email": "pas-une-adresse", "password": TYPED})

    assert answer.status_code == 422
    assert answer.json()["code"] == "validation_error"
    assert TYPED not in answer.text and "pas-une-adresse" not in answer.text
    # Where the problem is, and why, are still said.
    assert [problem["loc"] for problem in answer.json()["detail"]] == [["body", "email"]]
    assert all("input" not in problem for problem in answer.json()["detail"])
