from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from uuid import uuid4

from . import models
from .database import utcnow


def duplicate_as_new_type(
    db: Session,
    source: models.CaseType,
    name: str | None = None,
) -> models.CaseType:
    duplicate_id = str(uuid4())
    duplicate = models.CaseType(
        id=duplicate_id,
        family_id=duplicate_id,
        organization_id=source.organization_id,
        name=(name or f"Copie de {source.name}").strip(),
        description=source.description,
        response_templates=dict(source.response_templates or {}),
        decision_rules=dict(source.decision_rules or {}),
        version=1,
        status="draft",
        is_active=False,
    )
    db.add(duplicate)
    db.flush()
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == source.id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    for field in fields:
        db.add(
            models.FieldDefinition(
                case_type_id=duplicate.id,
                key=field.key,
                label=field.label,
                description=field.description,
                ai_optimized_description=field.ai_optimized_description,
                field_type=field.field_type,
                required=field.required,
                validation_rules=dict(field.validation_rules or {}),
                accepted_sources=list(field.accepted_sources or []),
                allowed_document_types=list(field.allowed_document_types or []),
                is_active=field.is_active,
                order_index=field.order_index,
            )
        )
    db.flush()
    return duplicate


def clone_as_draft(db: Session, source: models.CaseType) -> models.CaseType:
    family_id = source.family_id or source.id
    existing = db.scalar(
        select(models.CaseType).where(
            models.CaseType.family_id == family_id, models.CaseType.status == "draft"
        )
    )
    if existing:
        return existing
    version = (
        db.scalar(
            select(func.max(models.CaseType.version)).where(models.CaseType.family_id == family_id)
        )
        or source.version
    ) + 1
    draft = models.CaseType(
        organization_id=source.organization_id,
        family_id=family_id,
        previous_version_id=source.id,
        name=source.name,
        description=source.description,
        response_templates=dict(source.response_templates or {}),
        decision_rules=dict(source.decision_rules or {}),
        version=version,
        status="draft",
        is_active=False,
        catalog_key=source.catalog_key,
        catalog_version=source.catalog_version,
    )
    db.add(draft)
    db.flush()
    fields = db.scalars(
        select(models.FieldDefinition)
        .where(models.FieldDefinition.case_type_id == source.id)
        .order_by(models.FieldDefinition.order_index)
    ).all()
    for field in fields:
        db.add(
            models.FieldDefinition(
                case_type_id=draft.id,
                key=field.key,
                label=field.label,
                description=field.description,
                ai_optimized_description=field.ai_optimized_description,
                field_type=field.field_type,
                required=field.required,
                validation_rules=dict(field.validation_rules or {}),
                accepted_sources=list(field.accepted_sources or []),
                allowed_document_types=list(field.allowed_document_types or []),
                is_active=field.is_active,
                order_index=field.order_index,
            )
        )
    db.flush()
    return draft


def put_in_force(db: Session, item: models.CaseType) -> int:
    """Make this version the one new cases use; says how many mailboxes followed."""
    family_id = item.family_id or item.id
    db.execute(
        update(models.CaseType)
        .where(models.CaseType.family_id == family_id, models.CaseType.id != item.id)
        .values(is_active=False)
    )
    previous_ids = list(
        db.scalars(
            select(models.CaseType.id).where(
                models.CaseType.family_id == family_id, models.CaseType.id != item.id
            )
        ).all()
    )
    moved = 0
    if previous_ids:
        attached = models.Mailbox.case_type_id.in_(previous_ids)
        moved = db.scalar(select(func.count()).select_from(models.Mailbox).where(attached)) or 0
        db.execute(update(models.Mailbox).where(attached).values(case_type_id=item.id))
        # The other case types of a mailbox follow the version in force too.
        for mailbox in db.scalars(
            select(models.Mailbox).where(models.Mailbox.organization_id == item.organization_id)
        ):
            others = list(mailbox.additional_case_type_ids or [])
            if set(others) & set(previous_ids):
                mailbox.additional_case_type_ids = [
                    item.id if other in previous_ids else other for other in others
                ]
                moved += 1
    item.family_id = family_id
    item.is_active = True
    db.flush()
    return moved


def publish_version(db: Session, item: models.CaseType) -> models.CaseType:
    if item.status == "published":
        return item
    put_in_force(db, item)
    item.status = "published"
    item.published_at = utcnow()
    db.flush()
    return item
