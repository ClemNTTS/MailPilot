from io import BytesIO

import pytest
from docx import Document
from openpyxl import Workbook, load_workbook
from pptx import Presentation

from app.office import detect, render


def document_bytes(text: str) -> bytes:
    output = BytesIO()
    document = Document()
    document.add_paragraph(text)
    document.save(output)
    return output.getvalue()


def test_detect_and_render_simple_docx_variables():
    source = document_bytes("Fournisseur {{company_name}} — {{case.reference}}")
    assert detect(source, "docx") == ["case.reference", "company_name"]
    result = Document(
        BytesIO(render(source, "docx", {"company_name": "ACME", "case.reference": "SUP-42"}))
    )
    assert result.paragraphs[0].text == "Fournisseur ACME — SUP-42"


def test_refuses_control_blocks():
    with pytest.raises(ValueError, match="if/each"):
        detect(document_bytes("{{#if iban}}secret{{/if}}"), "docx")


def test_docx_detects_tables_headers_and_split_runs_without_losing_first_run_style():
    output = BytesIO()
    document = Document()
    paragraph = document.add_paragraph()
    first = paragraph.add_run("{{company_")
    first.bold = True
    paragraph.add_run("name}}")
    document.add_table(rows=1, cols=1).cell(0, 0).text = "{{iban}}"
    document.sections[0].header.paragraphs[0].text = "Dossier {{case.reference}}"
    document.save(output)
    assert detect(output.getvalue(), "docx") == ["case.reference", "company_name", "iban"]
    rendered = Document(
        BytesIO(
            render(
                output.getvalue(),
                "docx",
                {"company_name": "ACME", "iban": "FR76", "case.reference": "SUP-1"},
            )
        )
    )
    assert rendered.paragraphs[0].text == "ACME" and rendered.paragraphs[0].runs[0].bold
    assert rendered.tables[0].cell(0, 0).text == "FR76"
    assert rendered.sections[0].header.paragraphs[0].text == "Dossier SUP-1"


def test_pptx_and_xlsx_replace_simple_variables():
    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    box = slide.shapes.add_textbox(0, 0, 1000000, 1000000)
    paragraph = box.text_frame.paragraphs[0]
    paragraph.add_run().text = "{{company_"
    paragraph.add_run().text = "name}}"
    pptx = BytesIO()
    presentation.save(pptx)
    assert detect(pptx.getvalue(), "pptx") == ["company_name"]
    rendered_pptx = Presentation(BytesIO(render(pptx.getvalue(), "pptx", {"company_name": "ACME"})))
    assert rendered_pptx.slides[0].shapes[0].text == "ACME"
    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = "IBAN {{iban}}"
    sheet.oddHeader.center.text = "{{case.reference}}"
    xlsx = BytesIO()
    workbook.save(xlsx)
    assert detect(xlsx.getvalue(), "xlsx") == ["case.reference", "iban"]
    rendered_xlsx = load_workbook(
        BytesIO(render(xlsx.getvalue(), "xlsx", {"iban": "FR76", "case.reference": "SUP-1"}))
    )
    assert (
        rendered_xlsx.active["A1"].value == "IBAN FR76"
        and rendered_xlsx.active.oddHeader.center.text == "SUP-1"
    )
