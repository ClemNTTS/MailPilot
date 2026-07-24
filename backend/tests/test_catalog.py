from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import models
from app.catalog.installer import install_preset
from app.catalog.presets import CATALOG, catalog_item
from app.database import Base


EXPECTED_KEYS = {
    "supplier_onboarding",
    "invoice_processing",
    "hr_application",
    "customer_account",
    "insurance_claim",
    "purchase_request",
    "customer_complaint",
}


def test_catalog_contains_the_seven_required_business_presets() -> None:
    assert {item["key"] for item in CATALOG} == EXPECTED_KEYS


def test_every_catalog_preset_is_installation_ready() -> None:
    for item in CATALOG:
        assert item["version"] >= 1
        assert len(item["fields"]) >= 4
        assert item["expected_documents"]
        assert item["coherence_rules"]
        assert item["thresholds"]["automatic"] > item["thresholds"]["human_review"]
        assert item["procedure"]
        assert len(item["demo"]) >= 3
        assert item["template"]["title"]
        assert all(field["accepted_sources"] for field in item["fields"])


def test_catalog_lookup_is_explicit() -> None:
    assert catalog_item("supplier_onboarding")["name"] == "Onboarding fournisseur"
    assert catalog_item("does-not-exist") is None


def test_every_preset_installs_as_an_independent_draft(monkeypatch) -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    monkeypatch.setattr("app.catalog.installer.put", lambda *_args, **_kwargs: None)
    with Session(engine) as db:
        organization = models.Organization(name="Test", slug="test-catalog")
        db.add(organization)
        db.flush()
        installed = [
            install_preset(
                db,
                organization_id=organization.id,
                preset=preset,
            )
            for preset in CATALOG
        ]
        db.flush()

        assert len(installed) == 7
        assert len({item.family_id for item in installed}) == 7
        assert all(item.status == "draft" and not item.is_active for item in installed)
        for item, preset in zip(installed, CATALOG, strict=True):
            fields = db.scalars(
                select(models.FieldDefinition).where(models.FieldDefinition.case_type_id == item.id)
            ).all()
            assert len(fields) == len(preset["fields"])
            assert item.catalog_key == preset["key"]
            assert item.catalog_version == preset["version"]

        assert len(db.scalars(select(models.ProcedureDocument)).all()) == 7
        assert len(db.scalars(select(models.DocumentTemplate)).all()) == 7


def test_controlled_update_creates_a_new_version_without_overwrite(monkeypatch) -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    monkeypatch.setattr("app.catalog.installer.put", lambda *_args, **_kwargs: None)
    preset = catalog_item("invoice_processing")
    assert preset
    with Session(engine) as db:
        organization = models.Organization(name="Test", slug="test-update")
        db.add(organization)
        db.flush()
        original = install_preset(
            db,
            organization_id=organization.id,
            preset=preset,
        )
        updated = install_preset(
            db,
            organization_id=organization.id,
            preset=preset,
            source=original,
        )
        db.flush()

        assert updated.id != original.id
        assert updated.family_id == original.family_id
        assert updated.previous_version_id == original.id
        assert updated.version == 2
        assert original.version == 1
