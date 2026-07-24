from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import models
from app.database import Base
from app.repositories import ResourceRepository


def test_repository_resolves_direct_and_case_owned_tenant_scope() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    db = sessionmaker(engine, expire_on_commit=False)()
    organization = models.Organization(name="Organisation", slug="repository")
    db.add(organization)
    db.flush()
    case_type = models.CaseType(organization_id=organization.id, name="Type")
    db.add(case_type)
    db.flush()
    case = models.Case(
        organization_id=organization.id,
        case_type_id=case_type.id,
        external_reference="SUP-2026-REPOSITORY",
        title="Dossier",
        sender_email="supplier@example.com",
    )
    db.add(case)
    db.flush()
    review = models.HumanReview(case_id=case.id, reason="Contrôle")
    db.add(review)
    db.commit()

    repository = ResourceRepository(db)

    assert repository.scoped(models.Case, case.id).organization_id == organization.id
    assert repository.scoped(models.HumanReview, review.id).organization_id == organization.id
    assert not repository.scoped(models.Case, "missing").found
