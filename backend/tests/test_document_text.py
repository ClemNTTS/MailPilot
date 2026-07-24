from io import BytesIO

import fitz
from PIL import Image
from pptx import Presentation

from app import document_text


def test_scanned_pdf_uses_ocr(monkeypatch):
    image_output = BytesIO()
    Image.new("RGB", (20, 20), "white").save(image_output, format="PNG")
    pdf = fitz.open()
    page = pdf.new_page(width=100, height=100)
    page.insert_image(page.rect, stream=image_output.getvalue())
    monkeypatch.setattr(document_text, "_ocr", lambda image, languages="fra+eng": "IBAN FR76 3000")

    text, pages = document_text.extract(pdf.tobytes(), "application/pdf", "RIB.pdf")

    assert text == "IBAN FR76 3000"
    assert pages == 1


def test_ocr_can_be_disabled_for_scanned_pdf(monkeypatch):
    image_output = BytesIO()
    Image.new("RGB", (20, 20), "white").save(image_output, format="PNG")
    pdf = fitz.open()
    page = pdf.new_page(width=100, height=100)
    page.insert_image(page.rect, stream=image_output.getvalue())
    monkeypatch.setattr(
        document_text,
        "_ocr",
        lambda image, languages="fra+eng": (_ for _ in ()).throw(
            AssertionError("OCR should not run")
        ),
    )
    assert document_text.extract(
        pdf.tobytes(), "application/pdf", "scan.pdf", ocr_enabled=False
    ) == ("", 1)


def test_pdf_extraction_preserves_each_page_as_citable_text():
    pdf = fitz.open()
    first = pdf.new_page()
    first.insert_text((72, 72), "Raison sociale Atlas")
    second = pdf.new_page()
    second.insert_text((72, 72), "IBAN FR7630006000011234567890189")

    text, page_count, page_texts = document_text.extract_detailed(
        pdf.tobytes(),
        "application/pdf",
        "dossier.pdf",
    )

    assert page_count == 2
    assert "Atlas" in page_texts[0]
    assert "IBAN" in page_texts[1]
    assert text == "\n".join(page_texts)


def test_pptx_and_attached_email_are_extracted():
    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    slide.shapes.add_textbox(0, 0, 1000000, 1000000).text = "Procédure fournisseur"
    output = BytesIO()
    presentation.save(output)
    text, pages = document_text.extract(
        output.getvalue(),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "procedure.pptx",
    )
    assert text == "Procédure fournisseur" and pages == 1
    email = b"Subject: Complement RIB\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nIBAN FR76"
    email_text, _ = document_text.extract(email, "message/rfc822", "message.eml")
    assert "Complement RIB" in email_text and "IBAN FR76" in email_text
