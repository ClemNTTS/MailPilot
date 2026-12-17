from pathlib import Path

from app.office import detect, render


TEMPLATES = Path(__file__).resolve().parents[1] / "app" / "demo" / "data" / "templates"
EXPECTED = {
    "case.reference",
    "company_name",
    "registration_number",
    "address",
    "contact_email",
    "iban",
}
VALUES = {
    "case.reference": "SUP-2026-000123",
    "company_name": "Atlas Énergies SAS",
    "registration_number": "552081317",
    "address": "18 avenue des Lumières, 69003 Lyon",
    "contact_email": "camille@atlas.example",
    "iban": "FR7630006000011234567890189",
}


def test_demo_office_templates_are_detectable_and_renderable() -> None:
    for file_type in ("docx", "pptx", "xlsx"):
        data = (TEMPLATES / f"fiche-fournisseur.{file_type}").read_bytes()
        assert set(detect(data, file_type)) == EXPECTED
        rendered = render(data, file_type, VALUES)
        assert detect(rendered, file_type) == []
        assert len(rendered) > 2_000
