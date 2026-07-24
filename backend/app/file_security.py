"""Validation and antivirus boundaries for untrusted uploaded files."""

import re
import socket
import struct
import unicodedata
import zipfile
from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePath

OFFICE_MIMES = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
ALLOWED_MIMES = {
    "application/pdf",
    *OFFICE_MIMES.values(),
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/tiff",
    "text/plain",
    "text/csv",
    "message/rfc822",
}
EXECUTABLE_SIGNATURES = (
    b"MZ",
    b"\x7fELF",
    b"\xfe\xed\xfa\xce",
    b"\xfe\xed\xfa\xcf",
    b"\xcf\xfa\xed\xfe",
    b"\xce\xfa\xed\xfe",
)


@dataclass(frozen=True)
class FileInspection:
    filename: str
    detected_mime: str
    status: str
    reason: str | None = None

    @property
    def accepted(self) -> bool:
        return self.status == "accepted"


@dataclass(frozen=True)
class AntivirusResult:
    status: str
    signature: str | None = None
    detail: str | None = None


def sanitize_filename(value: str | None) -> str:
    name = PurePath((value or "piece-jointe").replace("\\", "/")).name
    name = unicodedata.normalize("NFKC", name).replace("\x00", "")
    name = re.sub(r"[^\w.() -]+", "_", name, flags=re.UNICODE).strip(" .") or "piece-jointe"
    stem, dot, suffix = name.rpartition(".")
    if len(name) > 180:
        name = f"{stem[:150]}.{suffix[:20]}" if dot else name[:180]
    return name


def _office_mime(data: bytes) -> str | None:
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            infos = archive.infolist()
            if len(infos) > 5_000 or sum(item.file_size for item in infos) > 100 * 1024 * 1024:
                return None
            if any(item.flag_bits & 0x1 for item in infos):
                return None
            names = {item.filename for item in infos}
            if any(name.casefold().endswith("vbaproject.bin") for name in names):
                return None
            if any(
                item.file_size > 1024 * 1024 and item.file_size / max(item.compress_size, 1) > 200
                for item in infos
            ):
                return None
            if "word/document.xml" in names:
                return OFFICE_MIMES["docx"]
            if "ppt/presentation.xml" in names:
                return OFFICE_MIMES["pptx"]
            if "xl/workbook.xml" in names:
                return OFFICE_MIMES["xlsx"]
    except (zipfile.BadZipFile, OSError):
        return None
    return None


def detect_mime(data: bytes, filename: str = "") -> str:
    if data.startswith(EXECUTABLE_SIGNATURES) or data.startswith(b"#!"):
        return "application/x-executable"
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith((b"II*\x00", b"MM\x00*")):
        return "image/tiff"
    if data.startswith(b"PK\x03\x04"):
        return _office_mime(data) or "application/zip"
    try:
        data[:8192].decode("utf-8")
        return "text/csv" if filename.casefold().endswith(".csv") else "text/plain"
    except UnicodeDecodeError:
        return "application/octet-stream"


def inspect_file(
    data: bytes, filename: str | None, declared_mime: str, max_bytes: int
) -> FileInspection:
    safe_name = sanitize_filename(filename)
    if len(data) > max_bytes:
        return FileInspection(
            safe_name, "application/octet-stream", "rejected", "attachment_too_large"
        )
    if not data:
        return FileInspection(safe_name, "application/octet-stream", "rejected", "attachment_empty")
    detected = detect_mime(data, safe_name)
    if detected == "application/x-executable":
        return FileInspection(safe_name, detected, "quarantined", "executable_file")
    if detected in {"application/zip", "application/octet-stream"}:
        return FileInspection(safe_name, detected, "quarantined", "unsupported_or_suspicious_file")
    if detected == "application/pdf" and b"/Encrypt" in data[-65536:]:
        return FileInspection(safe_name, detected, "quarantined", "encrypted_pdf")
    if detected not in ALLOWED_MIMES:
        return FileInspection(safe_name, detected, "quarantined", "unsupported_file_type")
    declared = (declared_mime or "").split(";", 1)[0].strip().casefold()
    if (
        declared not in {"", "application/octet-stream", "binary/octet-stream"}
        and declared != detected
    ):
        return FileInspection(safe_name, detected, "quarantined", "mime_type_mismatch")
    return FileInspection(safe_name, detected, "accepted")


class ClamAVScanner:
    def __init__(self, host: str, port: int, timeout: float = 20) -> None:
        self.host, self.port, self.timeout = host, port, timeout

    def scan(self, data: bytes) -> AntivirusResult:
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout) as client:
                client.sendall(b"zINSTREAM\0")
                for offset in range(0, len(data), 64 * 1024):
                    chunk = data[offset : offset + 64 * 1024]
                    client.sendall(struct.pack("!I", len(chunk)) + chunk)
                client.sendall(struct.pack("!I", 0))
                response = client.recv(4096).rstrip(b"\0").decode("utf-8", errors="replace")
        except OSError as exc:
            return AntivirusResult("error", detail=str(exc)[:300])
        if response.endswith(" OK"):
            return AntivirusResult("clean")
        if " FOUND" in response:
            return AntivirusResult(
                "infected", signature=response.rsplit(":", 1)[-1].replace("FOUND", "").strip()
            )
        return AntivirusResult("error", detail=response[:300])
