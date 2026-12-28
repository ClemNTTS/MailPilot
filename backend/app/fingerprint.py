"""What an installation holds, in a few lines: ``python -m app.fingerprint``.

Run it before a backup and after its restore: the two outputs must be identical. It
counts the rows, reads every stored document back and compares it with the checksum kept
at ingestion, and checks that every secret encrypted in the database still opens with the
installation's key. It prints no content and no secret.
"""

# ruff: noqa: E402
from .first_boot import reload_with_secrets

if __name__ == "__main__":
    # Before the settings are read: see reload_with_secrets.
    reload_with_secrets("app.fingerprint")

import hashlib
import json
import sys

from cryptography.fernet import InvalidToken
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models, storage
from .database import SessionLocal, settings
from .security import cipher

COUNTED = (
    models.Organization,
    models.User,
    models.Mailbox,
    models.CaseType,
    models.Case,
    models.EmailMessage,
    models.Attachment,
    models.ExtractedFieldValue,
    models.ProcedureDocument,
    models.ProcedureChunk,
    models.AuditEvent,
)
# Every column holding a value encrypted with the installation's key.
ENCRYPTED = (
    models.Mailbox.encrypted_password,
    models.OrganizationSettings.ai_api_key_encrypted,
    models.OrganizationSettings.sender_password_encrypted,
)


def documents(db: Session) -> dict[str, object]:
    """Every attachment read back from the storage and checked against its checksum."""
    digest, missing, altered, count = hashlib.sha256(), 0, 0, 0
    for key, expected in db.execute(
        select(models.Attachment.storage_key, models.Attachment.sha256).order_by(
            models.Attachment.storage_key
        )
    ):
        count += 1
        try:
            content = storage.get(key)
        except Exception:
            missing += 1
            continue
        actual = hashlib.sha256(content).hexdigest()
        altered += actual != expected
        digest.update(actual.encode())
    return {"read": count, "missing": missing, "altered": altered, "sha256": digest.hexdigest()}


def secrets(db: Session) -> dict[str, int]:
    opened = unreadable = 0
    for column in ENCRYPTED:
        for value in db.scalars(select(column).where(column.is_not(None), column != "")):
            try:
                cipher().decrypt((value or "").encode())
                opened += 1
            except (InvalidToken, ValueError):
                unreadable += 1
    return {"opened": opened, "unreadable": unreadable}


def fingerprint(db: Session) -> dict[str, object]:
    return {
        "rows": {
            model.__tablename__: db.scalar(select(func.count()).select_from(model))
            for model in COUNTED
        },
        "last_case": db.scalar(select(func.max(models.Case.external_reference))),
        "documents": documents(db),
        "secrets": secrets(db),
    }


def stored_objects() -> int:
    """How many files the storage holds, whether a row still points to them or not."""
    pages = storage.client().get_paginator("list_objects_v2").paginate(Bucket=settings.s3_bucket)
    return sum(page.get("KeyCount", 0) for page in pages)


def main() -> int:
    if "--stored-objects" in sys.argv:
        # ``python -m app.fingerprint --stored-objects``: what a removal left behind.
        print(stored_objects())
        return 0
    with SessionLocal() as db:
        result = fingerprint(db)
    print(json.dumps(result, indent=2, sort_keys=True))
    sound = not (
        result["documents"]["missing"]  # type: ignore[index]
        or result["documents"]["altered"]  # type: ignore[index]
        or result["secrets"]["unreadable"]  # type: ignore[index]
    )
    return 0 if sound else 1


if __name__ == "__main__":
    sys.exit(main())
