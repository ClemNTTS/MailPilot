import re
from collections.abc import Iterator

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models, schemas
from app.case_type_config import configuration_errors
from app.catalog.installer import _document_bytes, install_preset, response_templates
from app.catalog.presets import CATALOG, catalog_item
from app.classification import DOCUMENT_TYPES
from app.database import Base
from app.office import detect
from app.validators import validate_value

EXPECTED_KEYS = {
    "supplier_onboarding",
    "invoice_processing",
    "purchase_request",
    "expense_report",
    "customer_account",
    "customer_complaint",
    "contact_details_update",
    "bank_details_change",
    "hr_application",
    "insurance_claim",
    "insurance_termination",
    "insurance_certificate_request",
    "kyc_legal_entity",
    "fund_order",
}
# Rule keys that validators.py, coherence.py and services.py really read, per field type.
COMMON_RULES = {"cross_checks", "on_failure"}
TEXT_RULES = {"min_length", "max_length", "regex"}
IMPLEMENTED_RULES: dict[str, set[str]] = {
    "text": TEXT_RULES,
    "long_text": TEXT_RULES,
    "address": TEXT_RULES,
    "document": TEXT_RULES,
    "date": {"must_be_past", "must_be_future", "max_age_days"},
    "datetime": {"must_be_past", "must_be_future", "max_age_days"},
    "phone": {"country"},
    "registration_number": {"regex", "country"},
    "enum": {"allowed_values"},
    "iban": {"holder_match_threshold"},
    "email": set(),
    "integer": set(),
    "decimal": set(),
    "boolean": set(),
    "json": set(),
}
# The extraction model copies values verbatim: a category nobody writes cannot be extracted.
NOT_EXTRACTABLE_TYPES = {"enum", "boolean", "json", "document"}
PRESETS = [pytest.param(preset, id=preset["key"]) for preset in CATALOG]


@pytest.fixture
def db(monkeypatch: pytest.MonkeyPatch) -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    monkeypatch.setattr("app.catalog.installer.put", lambda *_args, **_kwargs: None)
    with Session(engine) as session:
        yield session


def _organization(db: Session) -> models.Organization:
    organization = models.Organization(name="Test", slug="test-catalog")
    db.add(organization)
    db.flush()
    return organization


def test_catalog_contains_the_expected_presets_once() -> None:
    keys = [item["key"] for item in CATALOG]
    assert len(keys) == len(set(keys))
    assert set(keys) == EXPECTED_KEYS
    names = [item["name"] for item in CATALOG]
    assert len(names) == len(set(names))


def test_catalog_lookup_is_explicit() -> None:
    assert catalog_item("supplier_onboarding")["name"] == "Onboarding fournisseur"
    assert catalog_item("does-not-exist") is None


def test_presets_other_code_relies_on_keep_their_field_keys() -> None:
    # The demo and the evaluation datasets address these fields by key.
    assert [field["key"] for field in catalog_item("supplier_onboarding")["fields"]] == [
        "company_name",
        "registration_number",
        "iban",
        "account_holder",
        "contact_email",
    ]
    assert [field["key"] for field in catalog_item("insurance_claim")["fields"]] == [
        "policy_number",
        "claimant_name",
        "incident_date",
        "incident_location",
        "estimated_amount",
    ]


@pytest.mark.parametrize("preset", PRESETS)
def test_preset_is_complete(preset: dict) -> None:
    assert preset["version"] >= 1
    assert preset["name"] and preset["summary"] and preset["icon"]
    assert len(preset["fields"]) >= 4
    assert any(field["required"] for field in preset["fields"])
    assert preset["expected_documents"]
    assert preset["coherence_rules"]
    assert 1 >= preset["thresholds"]["automatic"] > preset["thresholds"]["human_review"] > 0
    assert preset["procedure"]
    assert len(preset["demo"]) >= 3
    assert preset["template"]["name"] and preset["template"]["title"]
    assert preset["template"]["lines"]


@pytest.mark.parametrize("preset", PRESETS)
def test_preset_fields_pass_the_same_validation_as_the_editor(preset: dict) -> None:
    keys = [field["key"] for field in preset["fields"]]
    assert len(keys) == len(set(keys))
    labels = [field["label"] for field in preset["fields"]]
    assert len(labels) == len(set(labels))
    for definition in preset["fields"]:
        field = schemas.FieldIn(**definition)
        assert field.field_type not in NOT_EXTRACTABLE_TYPES
        assert field.label.strip() and len(field.description) > 20
        assert field.accepted_sources
        assert set(field.allowed_document_types) <= set(DOCUMENT_TYPES)


@pytest.mark.parametrize("preset", PRESETS)
def test_preset_rules_only_use_implemented_keys(preset: dict) -> None:
    for definition in preset["fields"]:
        rules = definition["validation_rules"]
        allowed = IMPLEMENTED_RULES[definition["field_type"]] | COMMON_RULES
        assert set(rules) <= allowed, f"{preset['key']}.{definition['key']}: {sorted(rules)}"
        if "regex" in rules:
            re.compile(rules["regex"])
        if "on_failure" in rules:
            assert rules["on_failure"] in {"warning", "human_review", "blocked"}
    fields = [models.FieldDefinition(**definition) for definition in preset["fields"]]
    assert configuration_errors(fields) == []
    types = {definition["key"]: definition["field_type"] for definition in preset["fields"]}
    for definition in preset["fields"]:
        for check in definition["validation_rules"].get("cross_checks", []):
            if check["operator"] in {"date_before", "date_after"}:
                assert types[definition["key"]] == types[check["with"]] == "date"
            if check["operator"] == "country_matches_iban":
                assert types[check["with"]] == "iban"


@pytest.mark.parametrize("preset", PRESETS)
def test_preset_template_only_references_existing_fields(preset: dict) -> None:
    keys = {field["key"] for field in preset["fields"]}
    variables = set(detect(_document_bytes(preset["template"]), "docx"))
    assert variables, "a template without any variable fills nothing"
    assert variables <= keys
    required = {field["key"] for field in preset["fields"] if field["required"]}
    assert required & variables


@pytest.mark.parametrize("preset", PRESETS)
def test_installed_case_type_can_be_saved_from_the_editor(preset: dict) -> None:
    # The editor sends back what it received: the installed content must pass its validation.
    templates = response_templates(preset)
    assert {"acknowledgement", "incomplete", "complete"} <= set(templates)
    assert "{{missing_fields}}" in templates["incomplete"]["body"]
    for template in templates.values():
        assert "{{reference}}" in template["subject"]
    schemas.CaseTypeIn(
        name=preset["name"],
        description=preset["summary"],
        response_templates=templates,
        decision_rules={},
    )


def test_every_preset_installs_as_an_independent_draft(db: Session) -> None:
    organization = _organization(db)
    installed = [
        install_preset(db, organization_id=organization.id, preset=preset) for preset in CATALOG
    ]
    db.flush()

    assert len({item.family_id for item in installed}) == len(CATALOG)
    assert all(item.status == "draft" and not item.is_active for item in installed)
    for item, preset in zip(installed, CATALOG, strict=True):
        fields = db.scalars(
            select(models.FieldDefinition)
            .where(models.FieldDefinition.case_type_id == item.id)
            .order_by(models.FieldDefinition.order_index)
        ).all()
        assert [field.key for field in fields] == [field["key"] for field in preset["fields"]]
        assert item.catalog_key == preset["key"]
        assert item.catalog_version == preset["version"]
        schemas.CaseTypeIn(
            name=item.name,
            description=item.description,
            response_templates=item.response_templates,
            decision_rules=item.decision_rules,
        )

    assert len(db.scalars(select(models.ProcedureDocument)).all()) == len(CATALOG)
    templates = db.scalars(select(models.DocumentTemplate)).all()
    assert len(templates) == len(CATALOG)
    for template in templates:
        assert template.variable_mapping == {name: name for name in template.detected_variables}


def test_controlled_update_creates_a_new_version_without_overwrite(db: Session) -> None:
    preset = catalog_item("invoice_processing")
    assert preset
    organization = _organization(db)
    original = install_preset(db, organization_id=organization.id, preset=preset)
    updated = install_preset(db, organization_id=organization.id, preset=preset, source=original)
    db.flush()

    assert updated.id != original.id
    assert updated.family_id == original.family_id
    assert updated.previous_version_id == original.id
    assert updated.version == 2
    assert original.version == 1


def test_a_changed_preset_is_offered_as_an_update_to_older_installs(db: Session) -> None:
    from app.catalog.router import _annotated

    organization = _organization(db)
    current = catalog_item("invoice_processing")
    assert current
    older = {**current, "version": current["version"] - 1}
    assert older["version"] >= 1, "bump the version when the content of a preset changes"
    install_preset(db, organization_id=organization.id, preset=older)
    install_preset(db, organization_id=organization.id, preset=catalog_item("fund_order"))
    db.flush()

    listed = {item["key"]: item for item in _annotated(db, organization.id)}
    assert listed["invoice_processing"]["installed"]
    assert listed["invoice_processing"]["update_available"]
    assert listed["fund_order"]["installed"]
    assert not listed["fund_order"]["update_available"]
    assert not listed["expense_report"]["installed"]
    assert not listed["expense_report"]["update_available"]


def test_preset_rules_behave_as_their_procedure_says() -> None:
    kyc = {field["key"]: field for field in catalog_item("kyc_legal_entity")["fields"]}
    assert not validate_value("date", "2020-01-01", kyc["kbis_date"]["validation_rules"]).valid
    isin = next(f for f in catalog_item("fund_order")["fields"] if f["key"] == "isin")
    assert validate_value("text", "FR0010315770", isin["validation_rules"]).valid
    assert not validate_value("text", "FR001031577", isin["validation_rules"]).valid


def test_an_update_stops_citing_the_previous_catalogue_procedure(db: Session) -> None:
    preset = catalog_item("invoice_processing")
    assert preset
    organization = _organization(db)
    original = install_preset(db, organization_id=organization.id, preset=preset)
    install_preset(db, organization_id=organization.id, preset=preset, source=original)
    db.flush()

    procedures = db.scalars(
        select(models.ProcedureDocument).order_by(models.ProcedureDocument.version)
    ).all()
    assert [item.status for item in procedures] == ["superseded", "indexed"]
