from types import SimpleNamespace

from app import models
from app.mail import signed


class Database:
    def __init__(self, name: str | None) -> None:
        self.name = name

    def get(self, model: type, key: str) -> object | None:
        assert model is models.Organization and key == "org-1"
        return SimpleNamespace(name=self.name) if self.name is not None else None


def test_a_bare_closing_formula_takes_the_organization_name() -> None:
    body = signed(Database("Boréal SAS"), "org-1", "Bonjour,\n\nMerci.\n\nCordialement,")  # type: ignore[arg-type]

    assert body.endswith("Cordialement,\nBoréal SAS")


def test_a_reply_already_signed_is_left_alone() -> None:
    body = "Bonjour,\n\nMerci.\n\nCordialement,\nLe service achats"

    assert signed(Database("Boréal SAS"), "org-1", body) == body  # type: ignore[arg-type]


def test_no_name_means_no_signature() -> None:
    body = "Bonjour,\n\nCordialement,"

    assert signed(Database("  "), "org-1", body) == body  # type: ignore[arg-type]
    assert signed(Database(None), "org-1", body) == body  # type: ignore[arg-type]
