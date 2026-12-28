"""Fields a case type could reuse: those of the organization's other types, and the
variables its document templates expect. Everything is read within one organization."""

import json
import re
import unicodedata
from typing import Literal, cast

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models
from ..answer_shapes import ValidationRulesOut
from ..schemas import ANSWER, FieldType


class FieldSuggestionOrigin(BaseModel):
    kind: Literal["case_type", "template"]
    id: str
    name: str
    version: int
    status: str


class FieldSuggestion(BaseModel):
    model_config = ANSWER
    key: str
    label: str
    description: str = ""
    ai_optimized_description: str | None = None
    field_type: FieldType = "text"
    required: bool = False
    validation_rules: ValidationRulesOut = Field(default_factory=dict)
    accepted_sources: list[str] = Field(default_factory=list)
    allowed_document_types: list[str] = Field(default_factory=list)
    origins: list[FieldSuggestionOrigin] = Field(default_factory=list)
    # Only a template names it: the label and the type are guesses to check.
    from_template_only: bool = False
    already_added: bool = False


class FieldSuggestionList(BaseModel):
    items: list[FieldSuggestion]


def variable_key(name: str) -> str:
    """ "Société.Nom" → "societe_nom": the same rule as the field form applies to a label."""
    plain = "".join(
        character
        for character in unicodedata.normalize("NFD", name)
        if not unicodedata.combining(character)
    )
    key = re.sub(r"[^a-z0-9]+", "_", plain.lower()).strip("_")
    if key[:1].isdigit():
        key = f"champ_{key}"
    return key[:60].rstrip("_")


def variable_label(name: str) -> str:
    """ "raison_sociale" → "Raison sociale", "supplierName" → "Supplier name"."""
    words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", re.sub(r"[._]+", " ", name)).split()
    words = [word if word.isupper() else word.lower() for word in words]
    text = " ".join(words)
    return text[:1].upper() + text[1:]


def _reference_versions(
    db: Session, organization_id: str, excluded_family: str
) -> list[models.CaseType]:
    """One version per other type: the latest published one, else its latest draft."""
    versions = db.scalars(
        select(models.CaseType)
        .where(models.CaseType.organization_id == organization_id)
        .order_by(models.CaseType.version.desc())
    ).all()
    chosen: dict[str, models.CaseType] = {}
    for version in versions:
        family = version.family_id or version.id
        if family == excluded_family:
            continue
        current = chosen.get(family)
        if current is None or (current.status != "published" and version.status == "published"):
            chosen[family] = version
    return sorted(chosen.values(), key=lambda item: item.name.casefold())


def _reference_templates(db: Session, organization_id: str) -> list[models.DocumentTemplate]:
    """One version per template: the published one, else its latest draft."""
    versions = db.scalars(
        select(models.DocumentTemplate)
        .where(
            models.DocumentTemplate.organization_id == organization_id,
            models.DocumentTemplate.status.in_(("published", "draft")),
        )
        .order_by(models.DocumentTemplate.version.desc())
    ).all()
    chosen: dict[str, models.DocumentTemplate] = {}
    for version in versions:
        current = chosen.get(version.name)
        if current is None or (current.status != "published" and version.status == "published"):
            chosen[version.name] = version
    return sorted(chosen.values(), key=lambda item: item.name.casefold())


def field_suggestions(db: Session, case_type: models.CaseType) -> list[FieldSuggestion]:
    organization_id = case_type.organization_id
    own_keys = set(
        db.scalars(
            select(models.FieldDefinition.key).where(
                models.FieldDefinition.case_type_id == case_type.id
            )
        ).all()
    )
    types = _reference_versions(db, organization_id, case_type.family_id or case_type.id)
    by_type: dict[str, list[models.FieldDefinition]] = {}
    if types:
        for field in db.scalars(
            select(models.FieldDefinition)
            .where(
                models.FieldDefinition.case_type_id.in_([item.id for item in types]),
                models.FieldDefinition.is_active.is_(True),
            )
            .order_by(models.FieldDefinition.order_index)
        ).all():
            by_type.setdefault(field.case_type_id, []).append(field)

    # The same key may be defined differently from one type to another: one entry per
    # distinct definition, each listing where it comes from.
    definitions: dict[str, FieldSuggestion] = {}
    by_key: dict[str, list[FieldSuggestion]] = {}
    for item in types:
        origin = FieldSuggestionOrigin(
            kind="case_type", id=item.id, name=item.name, version=item.version, status=item.status
        )
        for field in by_type.get(item.id, []):
            rules = dict(field.validation_rules or {})
            identity = json.dumps(
                [
                    field.key,
                    field.label,
                    field.field_type,
                    field.required,
                    field.description,
                    rules,
                ],
                sort_keys=True,
                default=str,
            )
            suggestion = definitions.get(identity)
            if suggestion is None:
                suggestion = FieldSuggestion(
                    key=field.key,
                    label=field.label,
                    description=field.description or "",
                    ai_optimized_description=field.ai_optimized_description,
                    # Stored through FieldIn, which only takes these: the same list.
                    field_type=cast(FieldType, field.field_type),
                    required=field.required,
                    validation_rules=rules,
                    accepted_sources=list(field.accepted_sources or []),
                    allowed_document_types=list(field.allowed_document_types or []),
                    already_added=field.key in own_keys,
                )
                definitions[identity] = suggestion
                by_key.setdefault(field.key, []).append(suggestion)
            suggestion.origins.append(origin)

    for template in _reference_templates(db, organization_id):
        origin = FieldSuggestionOrigin(
            kind="template",
            id=template.id,
            name=template.name,
            version=template.version,
            status=template.status,
        )
        mapping = template.variable_mapping or {}
        seen: set[str] = set()
        for variable in template.detected_variables or []:
            # A mapped variable is filled from that field: the field is what is missing.
            target = str(mapping.get(variable) or variable)
            if target.startswith("case."):
                continue  # the case reference and title exist without any field
            key = variable_key(target)
            if not key or key in seen:
                continue
            seen.add(key)
            if key not in by_key:
                by_key[key] = [
                    FieldSuggestion(
                        key=key,
                        label=variable_label(target),
                        from_template_only=True,
                        already_added=key in own_keys,
                    )
                ]
            for suggestion in by_key[key]:
                suggestion.origins.append(origin)

    return sorted(
        (suggestion for group in by_key.values() for suggestion in group),
        key=lambda item: (item.already_added, item.label.casefold(), item.key),
    )
