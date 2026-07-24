from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models
from app.case_search import CaseFilters, case_query
from app.database import Base


def test_case_search_filters_extracted_values_and_tenant() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        first = models.Organization(name="A", slug="search-a")
        second = models.Organization(name="B", slug="search-b")
        db.add_all([first, second])
        db.flush()
        kind = models.CaseType(organization_id=first.id, family_id="family", name="Fournisseur")
        db.add(kind)
        db.flush()
        field = models.FieldDefinition(
            case_type_id=kind.id, key="company", label="Société", description="", field_type="text"
        )
        db.add(field)
        db.flush()
        visible = models.Case(
            organization_id=first.id,
            case_type_id=kind.id,
            external_reference="SUP-1",
            title="Dossier",
            sender_email="a@example.com",
        )
        hidden = models.Case(
            organization_id=second.id,
            case_type_id=kind.id,
            external_reference="SUP-2",
            title="Dossier",
            sender_email="b@example.com",
        )
        db.add_all([visible, hidden])
        db.flush()
        db.add(
            models.ExtractedFieldValue(
                case_id=visible.id,
                field_definition_id=field.id,
                display_value="ACME Industrie",
                confidence=1,
                source_type="email",
                extraction_method="test",
            )
        )
        db.commit()
        rows = db.scalars(case_query(first.id, CaseFilters(q="ACME"))).all()
        assert [item.id for item in rows] == [visible.id]
