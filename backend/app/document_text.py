from io import BytesIO
from email import policy
from email.parser import BytesParser
import fitz
import pytesseract
from docx import Document
from openpyxl import load_workbook
from PIL import Image
from pptx import Presentation


def _ocr(image: Image.Image, languages: str = "fra+eng") -> str:
    try:
        return pytesseract.image_to_string(image, lang=languages)
    except pytesseract.TesseractError:
        return pytesseract.image_to_string(image, lang="eng")


def extract_detailed(
    data: bytes,
    mime_type: str,
    filename: str,
    *,
    ocr_enabled: bool = True,
    ocr_languages: str = "fra+eng",
) -> tuple[str, int | None, list[str]]:
    name = filename.lower()
    if mime_type == "application/pdf" or name.endswith(".pdf"):
        doc = fitz.open(stream=data, filetype="pdf")
        parts = []
        for page in doc:
            text = page.get_text().strip()
            if not text and ocr_enabled:
                pixmap = page.get_pixmap(matrix=fitz.Matrix(3, 3), alpha=False)
                text = _ocr(
                    Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples),
                    ocr_languages,
                ).strip()
            parts.append(text)
        return "\n".join(parts), len(doc), parts
    if name.endswith(".docx"):
        doc = Document(BytesIO(data))
        text = "\n".join(p.text for p in doc.paragraphs)
        return text, None, [text]
    if name.endswith(".xlsx"):
        book = load_workbook(BytesIO(data), read_only=True, data_only=True)
        text = "\n".join(
            " | ".join(str(v or "") for v in row)
            for sheet in book
            for row in sheet.iter_rows(values_only=True)
        )
        return text, None, [text]
    if name.endswith(".pptx"):
        presentation = Presentation(BytesIO(data))
        texts = []
        slide_texts = []
        for slide in presentation.slides:
            current = []
            for shape in slide.shapes:
                if hasattr(shape, "text") and shape.text:
                    current.append(shape.text)
                if getattr(shape, "has_table", False):
                    current.extend(
                        cell.text for row in shape.table.rows for cell in row.cells if cell.text
                    )
            slide_text = "\n".join(current)
            slide_texts.append(slide_text)
            texts.extend(current)
        return "\n".join(texts), len(presentation.slides), slide_texts
    if mime_type == "message/rfc822" or name.endswith(".eml"):
        message = BytesParser(policy=policy.default).parsebytes(data)
        parts = [str(message.get("subject", ""))]
        for part in message.walk():
            if (
                part.get_content_type() == "text/plain"
                and part.get_content_disposition() != "attachment"
            ):
                try:
                    parts.append(part.get_content())
                except (LookupError, UnicodeDecodeError):
                    payload = part.get_payload(decode=True)
                    parts.append(
                        payload.decode("utf-8", errors="replace")
                        if isinstance(payload, bytes)
                        else str(payload)
                    )
        text = "\n".join(parts)
        return text, None, [text]
    if mime_type.startswith("text/"):
        text = data.decode("utf-8", errors="replace")
        return text, None, [text]
    if mime_type.startswith("image/") or name.endswith((".png", ".jpg", ".jpeg", ".tif", ".tiff")):
        text = _ocr(Image.open(BytesIO(data)), ocr_languages).strip() if ocr_enabled else ""
        return text, 1, [text]
    return "", None, []


def extract(
    data: bytes,
    mime_type: str,
    filename: str,
    *,
    ocr_enabled: bool = True,
    ocr_languages: str = "fra+eng",
) -> tuple[str, int | None]:
    text, pages, _ = extract_detailed(
        data,
        mime_type,
        filename,
        ocr_enabled=ocr_enabled,
        ocr_languages=ocr_languages,
    )
    return text, pages
