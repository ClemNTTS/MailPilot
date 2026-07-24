from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.case_type_versions import clone_as_draft, duplicate_as_new_type, publish_version
from app.database import Base


def test_clone_creates_immutable_version_and_copies_fields() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="org-version")
        db.add(org)
        db.flush()
        source = models.CaseType(
            organization_id=org.id,
            name="Fournisseur",
            version=1,
            status="published",
            is_active=True,
            response_templates={"incomplete": {"subject": "Objet", "body": "Corps {{reference}}"}},
            decision_rules={"minimum_completeness": 90},
        )
        db.add(source)
        db.flush()
        source.family_id = source.id
        db.add(
            models.FieldDefinition(
                case_type_id=source.id,
                key="iban",
                label="IBAN",
                description="IBAN",
                field_type="iban",
                required=True,
                accepted_sources=["attachment"],
                allowed_document_types=["bank_details"],
                is_active=False,
            )
        )
        db.commit()
        draft = clone_as_draft(db, source)
        db.commit()
        copied = db.scalar(
            select(models.FieldDefinition).where(models.FieldDefinition.case_type_id == draft.id)
        )
        assert (
            draft.id != source.id
            and draft.family_id == source.id
            and draft.version == 2
            and draft.status == "draft"
        )
        assert copied and copied.key == "iban"
        assert copied.accepted_sources == ["attachment"]
        assert copied.allowed_document_types == ["bank_details"]
        assert copied.is_active is False
        assert draft.response_templates == source.response_templates
        assert draft.decision_rules == source.decision_rules
        assert source.status == "published" and source.version == 1


def test_publish_switches_active_version_and_mailbox() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="org-publish")
        db.add(org)
        db.flush()
        source = models.CaseType(
            organization_id=org.id, name="Fournisseur", status="published", is_active=True
        )
        db.add(source)
        db.flush()
        source.family_id = source.id
        mailbox = models.Mailbox(
            organization_id=org.id,
            name="Boîte",
            email_address="x@example.com",
            host="imap.example.com",
            username="x",
            encrypted_password="x",
            case_type_id=source.id,
        )
        db.add(mailbox)
        db.commit()
        draft = clone_as_draft(db, source)
        publish_version(db, draft)
        db.commit()
        assert not source.is_active and draft.is_active and draft.status == "published"
        assert mailbox.case_type_id == draft.id


def test_duplicate_creates_independent_family() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        org = models.Organization(name="Org", slug="org-duplicate")
        db.add(org)
        db.flush()
        source = models.CaseType(
            organization_id=org.id,
            name="Fournisseur",
            version=3,
            status="published",
            is_active=True,
            decision_rules={"minimum_completeness": 95},
        )
        db.add(source)
        db.flush()
        source.family_id = source.id
        db.add(
            models.FieldDefinition(
                case_type_id=source.id,
                key="iban",
                label="IBAN",
                description="IBAN",
                field_type="iban",
                allowed_document_types=["bank_details"],
            )
        )
        db.commit()
        duplicate = duplicate_as_new_type(db, source)
        db.commit()
        copied = db.scalar(
            select(models.FieldDefinition).where(
                models.FieldDefinition.case_type_id == duplicate.id
            )
        )
        assert duplicate.id != source.id
        assert duplicate.family_id == duplicate.id
        assert duplicate.version == 1 and duplicate.status == "draft"
        assert duplicate.name == "Copie de Fournisseur"
        assert copied and copied.allowed_document_types == ["bank_details"]
