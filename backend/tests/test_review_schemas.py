import pytest
from pydantic import ValidationError

from app.schemas import ResolveReview


def test_review_decision_requires_a_meaningful_comment() -> None:
    with pytest.raises(ValidationError):
        ResolveReview(decision="approved", comment="")
    with pytest.raises(ValidationError):
        ResolveReview(decision="rejected", comment="ok")
    result = ResolveReview(decision="approved", comment="IBAN vérifié avec le justificatif.")
    assert result.decision == "approved"
