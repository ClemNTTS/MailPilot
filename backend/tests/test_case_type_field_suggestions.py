import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app import models
from app.api.dependencies import current_user
from app.case_types import router
from app.case_types.suggestions import variable_key, variable_label
from app.database import Base, get_db
from app.main import app


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def member(db: Session, slug: str, role: str = "admin") -> models.User:
    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"{role}@{slug}.example",
        full_name=role,
        password_hash="x",
        role=role,
    )
    db.add(user)
    db.commit()
    return user


def case_type(
    db: Session,
    user: models.User,
    name: str,
    *,
    family: str | None = None,
    version: int = 1,
    status: str = "published",
) -> models.CaseType:
    item = models.CaseType(
        organization_id=user.organization_id,
        family_id=family or name,
        name=name,
        version=version,
        status=status,
    )
    db.add(item)
    db.commit()
    return item


def field(db: Session, owner: models.CaseType, key: str, label: str, **values) -> None:
    db.add(
        models.FieldDefinition(
            case_type_id=owner.id,
            key=key,
            label=label,
            description=values.pop("description", ""),
            field_type=values.pop("field_type", "text"),
            **values,
        )
    )
    db.commit()


def template(
    db: Session,
    user: models.User,
    name: str,
    variables: list[str],
    *,
    mapping: dict[str, str] | None = None,
    version: int = 1,
    status: str = "published",
) -> models.DocumentTemplate:
    item = models.DocumentTemplate(
        organization_id=user.organization_id,
        name=name,
        file_type="docx",
        original_filename=f"{name}.docx",
        storage_key=f"{name}-{version}",
        detected_variables=variables,
        variable_mapping=mapping or {},
        version=version,
        status=status,
    )
    db.add(item)
    db.commit()
    return item


def suggestions(db: Session, target: models.CaseType, user: models.User) -> list[dict]:
    return [item.model_dump() for item in router.suggest_fields(target.id, user, db)["items"]]


def origins(item: dict) -> list[tuple[str, str]]:
    return [(origin["kind"], origin["name"]) for origin in item["origins"]]


def test_fields_of_other_types_are_offered_with_their_whole_definition(db) -> None:
    user = member(db, "acme")
    supplier = case_type(db, user, "Onboarding fournisseur")
    field(
        db,
        supplier,
        "internal_reference",
        "Référence interne",
        description="La référence du bon de commande.",
        required=True,
        validation_rules={"regex": r"REF-\d{4}", "on_failure": "blocked"},
        accepted_sources=["attachment"],
        allowed_document_types=["invoice"],
    )
    field(db, supplier, "old_code", "Ancien code", is_active=False)
    target = case_type(db, user, "Sinistre", status="draft")

    items = suggestions(db, target, user)

    assert [item["key"] for item in items] == ["internal_reference"]  # inactive fields are left out
    item = items[0]
    assert item["label"] == "Référence interne"
    assert item["field_type"] == "text" and item["required"] is True
    assert item["description"] == "La référence du bon de commande."
    assert item["validation_rules"] == {"regex": r"REF-\d{4}", "on_failure": "blocked"}
    assert item["accepted_sources"] == ["attachment"]
    assert item["allowed_document_types"] == ["invoice"]
    assert origins(item) == [("case_type", "Onboarding fournisseur")]
    assert item["already_added"] is False and item["from_template_only"] is False


def test_another_organization_is_never_a_source(db) -> None:
    user = member(db, "acme")
    stranger = member(db, "globex")
    foreign_type = case_type(db, stranger, "Secret Globex")
    field(db, foreign_type, "globex_margin", "Marge Globex")
    template(db, stranger, "Contrat Globex", ["globex_clause"])
    own = case_type(db, user, "Fournisseur")
    field(db, own, "iban", "IBAN", field_type="iban")
    template(db, user, "Fiche fournisseur", ["raison_sociale"])
    target = case_type(db, user, "Sinistre", status="draft")

    items = suggestions(db, target, user)

    assert sorted(item["key"] for item in items) == ["iban", "raison_sociale"]
    names = {origin["name"] for item in items for origin in item["origins"]}
    assert names == {"Fournisseur", "Fiche fournisseur"}
    # Nor can the suggestions of a type from another organization be read at all.
    with pytest.raises(HTTPException) as refused:
        router.suggest_fields(foreign_type.id, user, db)
    assert refused.value.status_code == 403


def test_a_key_already_in_the_type_is_flagged_and_listed_last(db) -> None:
    user = member(db, "acme")
    supplier = case_type(db, user, "Fournisseur")
    field(db, supplier, "iban", "IBAN", field_type="iban")
    field(db, supplier, "siret", "SIRET", field_type="registration_number")
    template(db, user, "Fiche", ["iban", "ville"])
    target = case_type(db, user, "Sinistre", status="draft")
    field(db, target, "iban", "IBAN du sinistré", field_type="iban")
    field(db, target, "ville", "Ville", is_active=False)

    items = suggestions(db, target, user)

    assert [(item["key"], item["already_added"]) for item in items] == [
        ("siret", False),
        ("iban", True),
        ("ville", True),
    ]


def test_the_same_key_defined_differently_keeps_each_origin(db) -> None:
    user = member(db, "acme")
    for name, label in (
        ("Achat", "Montant HT"),
        ("Sinistre", "Montant réclamé"),
        ("Vente", "Montant HT"),
    ):
        owner = case_type(db, user, name)
        field(db, owner, "amount", label, field_type="decimal")
    target = case_type(db, user, "Nouveau", status="draft")

    items = suggestions(db, target, user)

    assert [(item["label"], origins(item)) for item in items] == [
        ("Montant HT", [("case_type", "Achat"), ("case_type", "Vente")]),
        ("Montant réclamé", [("case_type", "Sinistre")]),
    ]


def test_one_version_per_type_published_first_and_never_its_own_family(db) -> None:
    user = member(db, "acme")
    old = case_type(db, user, "Fournisseur", family="supplier", version=1, status="published")
    field(db, old, "published_field", "Champ publié")
    newer = case_type(db, user, "Fournisseur", family="supplier", version=2, status="draft")
    field(db, newer, "draft_field", "Champ en cours")
    only_draft = case_type(db, user, "Litige", family="dispute", version=1, status="draft")
    field(db, only_draft, "dispute_reason", "Motif du litige")
    target_v1 = case_type(db, user, "Sinistre", family="claim", version=1, status="published")
    field(db, target_v1, "removed_since", "Retiré depuis")
    target = case_type(db, user, "Sinistre", family="claim", version=2, status="draft")

    items = suggestions(db, target, user)

    assert sorted(item["key"] for item in items) == ["dispute_reason", "published_field"]
    statuses = {item["key"]: item["origins"][0]["status"] for item in items}
    assert statuses == {"dispute_reason": "draft", "published_field": "published"}


def test_template_variables_become_adjustable_text_fields(db) -> None:
    user = member(db, "acme")
    supplier = case_type(db, user, "Fournisseur")
    field(db, supplier, "iban", "IBAN", field_type="iban")
    template(
        db,
        user,
        "Fiche fournisseur",
        ["case.reference", "numero", "Société.Nom", "date_signature", "rib"],
        mapping={"numero": "case.reference", "rib": "iban"},
    )
    template(db, user, "Ancien courrier", ["abandonne"], status="superseded")
    template(db, user, "Contrat", ["date_signature"], version=1, status="published")
    template(db, user, "Contrat", ["brouillon_seulement"], version=2, status="draft")
    target = case_type(db, user, "Sinistre", status="draft")

    items = {item["key"]: item for item in suggestions(db, target, user)}

    assert sorted(items) == ["date_signature", "iban", "societe_nom"]
    signature = items["date_signature"]
    assert signature["label"] == "Date signature"
    assert signature["field_type"] == "text" and signature["required"] is False
    assert signature["validation_rules"] == {} and signature["from_template_only"] is True
    assert origins(signature) == [("template", "Contrat"), ("template", "Fiche fournisseur")]
    assert items["societe_nom"]["label"] == "Société nom"
    # A variable mapped to a field of another type is that field, with both origins.
    assert items["iban"]["field_type"] == "iban" and items["iban"]["from_template_only"] is False
    assert origins(items["iban"]) == [
        ("case_type", "Fournisseur"),
        ("template", "Fiche fournisseur"),
    ]


def test_variable_names_become_keys_and_labels() -> None:
    assert variable_key("Société.Nom") == "societe_nom"
    assert variable_key("2eme_signataire") == "champ_2eme_signataire"
    assert variable_label("supplierName") == "Supplier name"
    assert variable_label("IBAN_fournisseur") == "IBAN fournisseur"


def test_only_administrators_can_read_suggestions() -> None:
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(engine, expire_on_commit=False)
    with session_factory() as db:
        operator = member(db, "acme", role="operator")
        admin = models.User(
            organization_id=operator.organization_id,
            email="admin@acme.example",
            full_name="Admin",
            password_hash="x",
            role="admin",
        )
        db.add(admin)
        source = case_type(db, admin, "Fournisseur")
        field(db, source, "iban", "IBAN", field_type="iban")
        target_id = case_type(db, admin, "Sinistre", status="draft").id
    role = {"value": "operator"}

    def override_db():
        with session_factory() as db:
            yield db

    def override_user():
        with session_factory() as db:
            return db.query(models.User).filter_by(role=role["value"]).one()

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[current_user] = override_user
    try:
        client = TestClient(app)
        url = f"/api/v1/case-types/{target_id}/field-suggestions"
        refused = client.get(url)
        role["value"] = "admin"
        allowed = client.get(url)
    finally:
        app.dependency_overrides.clear()

    assert refused.status_code == 403
    assert allowed.status_code == 200
    assert [item["key"] for item in allowed.json()["items"]] == ["iban"]
