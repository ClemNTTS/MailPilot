import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models
from app.cases.router import attachment_pages, attachment_text
from app.database import Base


def _attachment(db: Session, organization: models.Organization, **fields) -> models.Attachment:
    kind = models.CaseType(
        organization_id=organization.id, family_id=organization.slug, name="Type"
    )
    db.add(kind)
    db.flush()
    case = models.Case(
        organization_id=organization.id,
        case_type_id=kind.id,
        external_reference=f"REF-{organization.slug}",
        title="Dossier",
        sender_email="a@example.com",
    )
    db.add(case)
    db.flush()
    item = models.Attachment(
        case_id=case.id,
        filename="rib.pdf",
        mime_type="application/pdf",
        size=10,
        storage_key="key",
        sha256="0" * 64,
        **fields,
    )
    db.add(item)
    db.flush()
    return item


def _user(db: Session, organization: models.Organization) -> models.User:
    user = models.User(
        organization_id=organization.id,
        email=f"user@{organization.slug}.example",
        full_name="User",
        password_hash="x",
    )
    db.add(user)
    db.flush()
    return user


def test_attachment_pages_prefers_page_texts_then_full_text() -> None:
    paged = models.Attachment(metadata_={"page_texts": ["un", "deux"]}, extracted_text="un deux")
    flat = models.Attachment(metadata_={}, extracted_text="tout")
    empty = models.Attachment(metadata_={}, extracted_text=None)
    assert attachment_pages(paged) == ["un", "deux"]
    assert attachment_pages(flat) == ["tout"]
    assert attachment_pages(empty) == []


def test_attachment_text_is_tenant_scoped_and_hides_quarantined_files() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        first = models.Organization(name="A", slug="text-a")
        second = models.Organization(name="B", slug="text-b")
        db.add_all([first, second])
        db.flush()
        readable = _attachment(db, first, extracted_text="IBAN FR76", extraction_status="completed")
        isolated = _attachment(db, second, extracted_text="x", extraction_status="quarantined")
        owner, outsider = _user(db, first), _user(db, second)
        db.commit()

        assert attachment_text(readable.id, owner, db)["pages"] == ["IBAN FR76"]
        with pytest.raises(HTTPException) as forbidden:
            attachment_text(readable.id, outsider, db)
        assert forbidden.value.status_code == 403
        with pytest.raises(HTTPException) as locked:
            attachment_text(isolated.id, outsider, db)
        assert locked.value.status_code == 423
