import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import ai_config, models
from app.case_types import router
from app.database import Base
from app.llm import ChatResult


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def admin(db: Session) -> models.User:
    organization = models.Organization(name="Acme", slug="acme")
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email="admin@acme.example",
        full_name="Admin",
        password_hash="x",
        role="admin",
    )
    db.add(user)
    db.commit()
    return user


def case_type(db: Session, user: models.User, version: int, status: str, previous=None):
    item = models.CaseType(
        organization_id=user.organization_id,
        family_id="family",
        name="Fournisseur",
        version=version,
        status=status,
        previous_version_id=previous,
    )
    db.add(item)
    db.flush()
    db.add(
        models.FieldDefinition(
            case_type_id=item.id,
            key="iban",
            label="IBAN",
            description="",
            field_type="iban",
        )
    )
    db.commit()
    return item


def test_a_draft_or_a_whole_unused_type_can_be_deleted(db) -> None:
    user = admin(db)
    published = case_type(db, user, 1, "published")
    draft = case_type(db, user, 2, "draft", previous=published.id)
    with pytest.raises(HTTPException) as refused:
        router.delete_type(published.id, False, user, db)
    assert refused.value.detail["code"] == "published_version_immutable"
    router.delete_type(draft.id, False, user, db)
    assert db.get(models.CaseType, draft.id) is None and db.get(models.CaseType, published.id)
    case_type(db, user, 3, "draft", previous=published.id)
    router.delete_type(published.id, True, user, db)
    assert db.scalars(select(models.CaseType)).all() == []
    assert db.scalars(select(models.FieldDefinition)).all() == []
    assert db.scalars(
        select(models.AuditEvent).where(models.AuditEvent.event_type == "case_type_deleted")
    ).all()


def test_a_type_that_cases_or_a_mailbox_use_is_kept(db) -> None:
    user = admin(db)
    used = case_type(db, user, 1, "published")
    mailbox = models.Mailbox(
        organization_id=user.organization_id,
        name="Achats",
        email_address="achats@acme.example",
        host="imap.example",
        username="achats",
        encrypted_password="x",
        case_type_id=used.id,
    )
    db.add(mailbox)
    db.commit()
    with pytest.raises(HTTPException) as refused:
        router.delete_type(used.id, True, user, db)
    assert "Achats" in refused.value.detail["message"]
    mailbox.case_type_id = None
    db.add(
        models.Case(
            organization_id=user.organization_id,
            case_type_id=used.id,
            external_reference="SUP-1",
            title="Dossier",
            sender_email="a@b.example",
        )
    )
    db.commit()
    with pytest.raises(HTTPException) as refused:
        router.delete_type(used.id, True, user, db)
    assert "1 dossier" in refused.value.detail["message"]
    assert db.get(models.CaseType, used.id)


def test_a_description_is_rewritten_by_the_configured_engine(db, monkeypatch) -> None:
    user = admin(db)
    seen: dict[str, str] = {}

    class Chat:
        def complete(self, system: str, prompt: str, schema: dict) -> ChatResult:
            seen["prompt"] = prompt
            return ChatResult({"instruction": "Dénomination légale figurant sur le Kbis."})

    local = ai_config.AIConfig("ollama", "ollama", "http://ollama:11434", "qwen2.5:7b")
    monkeypatch.setattr(router.ai_config, "for_organization", lambda *_: local)
    monkeypatch.setattr(router, "structured_chat", lambda config: Chat())
    answer = router.optimize_description(
        {"label": "Raison sociale", "description": "le nom de la boîte"}, user, db
    )
    assert answer["proposal"] == "Dénomination légale figurant sur le Kbis."
    assert "qwen2.5:7b" in answer["engine"] and "Raison sociale" in seen["prompt"]
    # No engine: say so instead of pretending to have rewritten anything.
    monkeypatch.setattr(router, "structured_chat", lambda config: None)
    with pytest.raises(HTTPException) as refused:
        router.optimize_description({"description": "le nom"}, user, db)
    assert refused.value.detail["code"] == "ai_engine_missing"
