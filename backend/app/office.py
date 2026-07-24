import re
from collections.abc import Iterable
from io import BytesIO
from typing import Any

from docx import Document
from openpyxl import load_workbook
from pptx import Presentation

VARIABLE = re.compile(r"{{\s*([a-zA-Z][\w.]*)\s*}}")
BLOCK = re.compile(r"{{\s*(#|/)(if|each)\b")


def _docx_paragraphs(document: Any) -> Iterable[Any]:
    yield from document.paragraphs
    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                yield from cell.paragraphs
                for nested in cell.tables:
                    for nested_row in nested.rows:
                        for nested_cell in nested_row.cells:
                            yield from nested_cell.paragraphs
    for section in document.sections:
        for container in (section.header, section.footer):
            yield from container.paragraphs
            for table in container.tables:
                for row in table.rows:
                    for cell in row.cells:
                        yield from cell.paragraphs


def _pptx_text_frames(shapes: Iterable[Any]) -> Iterable[Any]:
    for shape in shapes:
        if getattr(shape, "has_text_frame", False):
            yield shape.text_frame
        if getattr(shape, "has_table", False):
            for row in shape.table.rows:
                for cell in row.cells:
                    yield cell.text_frame
        nested = getattr(shape, "shapes", None)
        if nested is not None:
            yield from _pptx_text_frames(nested)


def _replace_runs(paragraph: Any, values: dict[str, object]) -> None:
    original = "".join(run.text for run in paragraph.runs)
    if not original:
        return
    rendered = VARIABLE.sub(lambda match: str(values.get(match.group(1), "")), original)
    if rendered == original:
        return
    paragraph.runs[0].text = rendered
    for run in paragraph.runs[1:]:
        run.text = ""


def _xlsx_header_footer_texts(sheet: Any) -> Iterable[str]:
    for container_name in (
        "oddHeader",
        "evenHeader",
        "firstHeader",
        "oddFooter",
        "evenFooter",
        "firstFooter",
    ):
        container = getattr(sheet, container_name)
        for section_name in ("left", "center", "right"):
            value = getattr(container, section_name).text
            if value:
                yield value


def detect(data: bytes, file_type: str) -> list[str]:
    texts: list[str] = []
    if file_type == "docx":
        document = Document(BytesIO(data))
        texts.extend(paragraph.text for paragraph in _docx_paragraphs(document))
    elif file_type == "pptx":
        presentation = Presentation(BytesIO(data))
        texts.extend(
            frame.text for slide in presentation.slides for frame in _pptx_text_frames(slide.shapes)
        )
    elif file_type == "xlsx":
        workbook = load_workbook(BytesIO(data), read_only=False)
        for sheet in workbook:
            texts.append(sheet.title)
            texts.extend(str(cell.value or "") for row in sheet.iter_rows() for cell in row)
            texts.extend(_xlsx_header_footer_texts(sheet))
    else:
        raise ValueError(f"Format Office non pris en charge : {file_type}")
    text = "\n".join(texts)
    if BLOCK.search(text):
        raise ValueError("Les blocs if/each ne sont pas pris en charge")
    return sorted(set(VARIABLE.findall(text)))


def render(data: bytes, file_type: str, values: dict[str, object]) -> bytes:
    replace = lambda text: VARIABLE.sub(lambda match: str(values.get(match.group(1), "")), text)
    output = BytesIO()
    if file_type == "docx":
        document = Document(BytesIO(data))
        for paragraph in _docx_paragraphs(document):
            _replace_runs(paragraph, values)
        document.save(output)
    elif file_type == "pptx":
        presentation = Presentation(BytesIO(data))
        for slide in presentation.slides:
            for frame in _pptx_text_frames(slide.shapes):
                for paragraph in frame.paragraphs:
                    _replace_runs(paragraph, values)
        presentation.save(output)
    elif file_type == "xlsx":
        workbook = load_workbook(BytesIO(data))
        for sheet in workbook:
            if VARIABLE.search(sheet.title):
                sheet.title = replace(sheet.title)[:31]
            for row in sheet.iter_rows():
                for cell in row:
                    if isinstance(cell.value, str) and VARIABLE.search(cell.value):
                        cell.value = replace(cell.value)
            for container_name in (
                "oddHeader",
                "evenHeader",
                "firstHeader",
                "oddFooter",
                "evenFooter",
                "firstFooter",
            ):
                container = getattr(sheet, container_name)
                for section_name in ("left", "center", "right"):
                    section = getattr(container, section_name)
                    if section.text and VARIABLE.search(section.text):
                        section.text = replace(section.text)
        workbook.save(output)
    else:
        raise ValueError(f"Format Office non pris en charge : {file_type}")
    return output.getvalue()
