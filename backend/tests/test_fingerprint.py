"""The fingerprint that proves a restore: same data, same lines; damage is named."""

import hashlib

import pytest
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from cryptography.fernet import Fernet

from app import fingerprint, models, storage
from app.database import settings
from app.security import cipher


@pytest.fixture
def installation(database_engine: Engine, monkeypatch: pytest.MonkeyPatch):
    stored = {"a.pdf": b"first document", "b.pdf": b"second document"}
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    monkeypatch.setattr(storage, "get", lambda key: stored[key])
    with Session(database_engine, expire_on_commit=False) as db:
        organization = models.Organization(name="Acme", slug="acme")
        db.add(organization)
        db.flush()
        kind = models.CaseType(
            organization_id=organization.id, family_id="family", name="T", description="T"
        )
        db.add(kind)
        db.flush()
        case = models.Case(
            organization_id=organization.id,
            case_type_id=kind.id,
            external_reference="MP-1",
            title="Dossier",
            sender_email="sender@supplier.example",
        )
        db.add(case)
        db.flush()
        for key, content in stored.items():
            db.add(
                models.Attachment(
                    case_id=case.id,
                    filename=key,
                    mime_type="application/pdf",
                    size=len(content),
                    storage_key=key,
                    sha256=hashlib.sha256(content).hexdigest(),
                )
            )
        db.add(
            models.OrganizationSettings(
                organization_id=organization.id,
                ai_api_key_encrypted=cipher().encrypt(b"not-a-real-key").decode(),
            )
        )
        db.commit()
        yield db, stored


def test_a_sound_installation_reads_the_same_twice(installation) -> None:
    db, _stored = installation
    first = fingerprint.fingerprint(db)
    assert first == fingerprint.fingerprint(db)
    assert first["rows"]["cases"] == 1 and first["rows"]["attachments"] == 2
    assert first["documents"] == {
        "read": 2,
        "missing": 0,
        "altered": 0,
        "sha256": first["documents"]["sha256"],
    }
    assert first["secrets"] == {"opened": 1, "unreadable": 0}
    assert "not-a-real-key" not in str(first)


def test_a_lost_or_altered_document_is_counted(installation) -> None:
    db, stored = installation
    sound = fingerprint.fingerprint(db)["documents"]["sha256"]
    stored["a.pdf"] = b"tampered"
    del stored["b.pdf"]
    documents = fingerprint.fingerprint(db)["documents"]
    assert (documents["missing"], documents["altered"]) == (1, 1)
    assert documents["sha256"] != sound


def test_a_secret_from_another_installation_does_not_open(installation, monkeypatch) -> None:
    db, _stored = installation
    monkeypatch.setattr(fingerprint, "cipher", lambda: Fernet(Fernet.generate_key()))
    assert fingerprint.fingerprint(db)["secrets"] == {"opened": 0, "unreadable": 1}
