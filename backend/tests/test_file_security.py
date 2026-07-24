from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

from app.file_security import OFFICE_MIMES, detect_mime, inspect_file, sanitize_filename


def office_file(member: str) -> bytes:
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr(member, "<xml />")
        archive.writestr("[Content_Types].xml", "<Types />")
    return output.getvalue()


def test_filename_is_reduced_to_a_safe_basename() -> None:
    assert sanitize_filename("../../dossier\\RIB société?.pdf") == "RIB société_.pdf"
    assert ".." not in sanitize_filename("../..\\evil.exe")


def test_executable_is_quarantined_even_with_pdf_extension() -> None:
    result = inspect_file(b"MZ" + b"0" * 200, "rib.pdf", "application/pdf", 1024)
    assert (result.status, result.reason) == ("quarantined", "executable_file")


def test_oversized_file_is_rejected_before_storage() -> None:
    result = inspect_file(b"x" * 11, "large.txt", "text/plain", 10)
    assert (result.status, result.reason) == ("rejected", "attachment_too_large")


def test_declared_mime_mismatch_is_quarantined() -> None:
    result = inspect_file(b"%PDF-1.7\nbody", "rib.pdf", "image/png", 1024)
    assert (result.detected_mime, result.status, result.reason) == (
        "application/pdf",
        "quarantined",
        "mime_type_mismatch",
    )


def test_office_archives_are_recognized_but_generic_zip_is_quarantined() -> None:
    docx = office_file("word/document.xml")
    assert detect_mime(docx, "test.docx") == OFFICE_MIMES["docx"]
    assert inspect_file(docx, "test.docx", OFFICE_MIMES["docx"], 100_000).accepted
    assert (
        inspect_file(office_file("payload.txt"), "archive.zip", "application/zip", 100_000).status
        == "quarantined"
    )


def test_encrypted_pdf_is_quarantined() -> None:
    result = inspect_file(
        b"%PDF-1.7\n1 0 obj /Encrypt true endobj", "secret.pdf", "application/pdf", 1024
    )
    assert (result.status, result.reason) == ("quarantined", "encrypted_pdf")


def test_macro_enabled_office_file_is_quarantined() -> None:
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", "<xml />")
        archive.writestr("word/vbaProject.bin", b"macro")
    result = inspect_file(output.getvalue(), "unsafe.docm", "application/octet-stream", 100_000)
    assert result.status == "quarantined"
