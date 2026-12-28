"""Removing the examples takes away what they brought, and nothing a person made."""

# ruff: noqa: F811  (fixtures imported from test_first_run)

import hashlib

import pytest
from sqlalchemy import func, select

from app import models, storage
from app.demo import removal
from app.demo.loader import DATA
from test_first_run import (  # noqa: F401  (fixtures)
    a_case_type,
    client,
    csrf,
    factory,
    fresh,
    installed,
)

PROCEDURE = DATA / "procedure-controle-fournisseur.txt"
TEMPLATE = DATA / "templates" / "fiche-fournisseur.docx"


@pytest.fixture
def objects(monkeypatch) -> dict[str, bytes]:
    """The document store, in memory."""
    kept: dict[str, bytes] = {}
    monkeypatch.setattr(storage, "get", lambda key: kept[key])
    monkeypatch.setattr(storage, "delete", lambda key: kept.pop(key, None))
    return kept


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def a_case(db, mailbox: models.Mailbox, reference: str, objects: dict[str, bytes]) -> models.Case:
    """A case as the pipeline leaves it: message, attachment, value, steps, journal."""
    case = models.Case(
        organization_id=mailbox.organization_id,
        case_type_id=mailbox.case_type_id,
        mailbox_id=mailbox.id,
        external_reference=reference,
        title=reference,
        sender_email="contact@fournisseur.example",
    )
    db.add(case)
    db.flush()
    message = models.EmailMessage(
        case_id=case.id,
        mailbox_id=mailbox.id,
        provider_message_id=f"<{reference}@fournisseur.example>",
        sender="contact@fournisseur.example",
        subject=reference,
        direction="inbound",
    )
    db.add(message)
    db.flush()
    content = reference.encode()
    attachment = models.Attachment(
        case_id=case.id,
        email_message_id=message.id,
        filename="kbis.pdf",
        mime_type="application/pdf",
        size=len(content),
        storage_key=f"attachments/{reference}.pdf",
        sha256=hashlib.sha256(content).hexdigest(),
    )
    objects[attachment.storage_key] = content
    db.add(attachment)
    execution = models.PipelineExecution(case_id=case.id)
    db.add(execution)
    db.flush()
    field = models.FieldDefinition(
        case_type_id=mailbox.case_type_id,
        key=f"company_{reference}",
        label="Raison sociale",
        description="",
        field_type="text",
    )
    db.add(field)
    db.flush()
    db.add_all(
        [
            models.ExtractedFieldValue(
                case_id=case.id,
                field_definition_id=field.id,
                source_type="attachment",
                extraction_method="deterministic",
                source_email_id=message.id,
                source_attachment_id=attachment.id,
            ),
            models.PipelineStep(
                execution_id=execution.id,
                case_id=case.id,
                name="extract",
                idempotency_key=f"{reference}:extract",
            ),
            models.HumanReview(case_id=case.id, reason="À valider"),
            models.AuditEvent(
                organization_id=mailbox.organization_id,
                case_id=case.id,
                event_type="case_created",
                entity_type="case",
                entity_id=case.id,
                message=f"Dossier {reference} créé",
            ),
        ]
    )
    db.flush()
    return case


def what_the_examples_bring(db, objects: dict[str, bytes], case_type_id: str, example_id: str):
    """Two example cases, their procedure and a template; and a person's own of each."""
    organization = db.scalar(select(models.Organization))
    example = db.get(models.Mailbox, example_id)
    real = models.Mailbox(
        organization_id=organization.id,
        name="Comptabilité",
        email_address="compta@martin.example",
        host="imap.martin.example",
        username="compta",
        encrypted_password="",
        case_type_id=case_type_id,
    )
    db.add(real)
    db.flush()
    a_case(db, example, "SUP-2026-000001", objects)
    a_case(db, example, "SUP-2026-000002", objects)
    kept = a_case(db, real, "SUP-2026-000003", objects)

    objects["procedures/shipped"] = PROCEDURE.read_bytes()
    objects["procedures/own"] = b"La procedure de Virginie"
    objects["templates/shipped"] = TEMPLATE.read_bytes()
    shipped = models.ProcedureDocument(
        organization_id=organization.id,
        name=removal.PROCEDURE_NAME,
        filename=PROCEDURE.name,
        storage_key="procedures/shipped",
    )
    own = models.ProcedureDocument(
        organization_id=organization.id,
        name=removal.PROCEDURE_NAME,
        filename="la-mienne.txt",
        storage_key="procedures/own",
    )
    template = models.DocumentTemplate(
        organization_id=organization.id,
        name=f"{removal.TEMPLATE_PREFIX} DOCX",
        file_type="docx",
        original_filename=TEMPLATE.name,
        storage_key="templates/shipped",
    )
    db.add_all([shipped, own, template])
    db.flush()
    db.add(
        models.ProcedureChunk(procedure_document_id=shipped.id, content="Extrait", chunk_index=0)
    )
    db.commit()
    return kept.id, own.id


@pytest.fixture
def loaded(installed, factory, objects):
    case_type_id = a_case_type(factory)
    example = installed.post(
        "/api/v1/demo/mailbox", headers=csrf(installed), json={"case_type_id": case_type_id}
    ).json()
    with factory() as db:
        kept_case, own_procedure = what_the_examples_bring(db, objects, case_type_id, example["id"])
    return {"case": kept_case, "procedure": own_procedure, "mailbox": example["id"]}


def test_removing_the_examples_leaves_only_what_a_person_made(
    installed, factory, objects, loaded
) -> None:
    removed = installed.post("/api/v1/demo/remove", headers=csrf(installed))

    assert removed.status_code == 200
    assert removed.json()["removed"] == {
        "cases": 2,
        "emails": 2,
        "documents": 2,
        "procedures": 1,
        "templates": 1,
    }
    with factory() as db:
        assert [case.id for case in db.scalars(select(models.Case))] == [loaded["case"]]
        assert [m.name for m in db.scalars(select(models.Mailbox))] == ["Comptabilité"]
        assert [p.id for p in db.scalars(select(models.ProcedureDocument))] == [loaded["procedure"]]
        for model, left in (
            (models.EmailMessage, 1),
            (models.Attachment, 1),
            (models.ExtractedFieldValue, 1),
            (models.PipelineExecution, 1),
            (models.PipelineStep, 1),
            (models.HumanReview, 1),
            (models.ProcedureChunk, 0),
            (models.DocumentTemplate, 0),
        ):
            assert count(db, model) == left, model.__tablename__
    assert sorted(objects) == ["attachments/SUP-2026-000003.pdf", "procedures/own"]


def test_the_journal_keeps_what_happened_to_the_examples(installed, factory, loaded) -> None:
    with factory() as db:
        before = count(db, models.AuditEvent)

    installed.post("/api/v1/demo/remove", headers=csrf(installed))

    with factory() as db:
        events = list(db.scalars(select(models.AuditEvent)))
        assert len(events) == before + 1
        told = [event.message for event in events]
        assert "Dossier SUP-2026-000001 créé" in told
        orphaned = [e for e in events if e.message == "Dossier SUP-2026-000001 créé"][0]
        assert orphaned.case_id is None
        last = [event for event in events if event.event_type == "demo_removed"][0]
        assert "2 dossiers" in last.message


def test_once_removed_the_examples_are_no_longer_offered(installed, loaded) -> None:
    assert installed.get("/api/v1/setup/checklist").json()["demo"]["state"] == "done"

    installed.post("/api/v1/demo/remove", headers=csrf(installed))

    after = installed.get("/api/v1/setup/checklist").json()
    assert after["demo"] == {"state": "removed", "detail": None}
    assert after["cases"] == 1
    again = installed.post("/api/v1/demo/remove", headers=csrf(installed))
    assert again.status_code == 200
    assert again.json()["removed"]["cases"] == 0


def test_examples_loaded_again_are_there_again(installed, factory, loaded) -> None:
    """From the command line, which leaves no word in the journal."""
    installed.post("/api/v1/demo/remove", headers=csrf(installed))

    installed.post(
        "/api/v1/demo/mailbox", headers=csrf(installed), json={"case_type_id": a_case_type(factory)}
    )

    assert installed.get("/api/v1/setup/checklist").json()["demo"]["state"] == "done"


def test_a_file_a_person_still_uses_stays_in_the_store(installed, factory, objects, loaded) -> None:
    """Stored files are named after their content: a second version shares the first's."""
    with factory() as db:
        organization = db.scalar(select(models.Organization))
        connector_template = models.DocumentTemplate(
            organization_id=organization.id,
            name="Ma fiche",
            file_type="docx",
            original_filename=TEMPLATE.name,
            storage_key="templates/shipped",
        )
        db.add(connector_template)
        db.commit()

    removed = installed.post("/api/v1/demo/remove", headers=csrf(installed)).json()

    assert removed["removed"]["templates"] == 1
    assert "templates/shipped" in objects


def test_a_message_never_joins_a_case_across_the_examples(installed, factory, loaded) -> None:
    """Else removing the examples would take a real message, or leave one of theirs."""
    from app.demo import keep_examples_apart

    with factory() as db:
        example = db.get(models.Mailbox, loaded["mailbox"])
        real = db.scalar(select(models.Mailbox).where(models.Mailbox.is_example.is_(False)))
        real_case = db.get(models.Case, loaded["case"])
        example_case = db.scalar(select(models.Case).where(models.Case.mailbox_id == example.id))

        assert keep_examples_apart(db, real_case, example) is None
        assert keep_examples_apart(db, example_case, real) is None
        assert keep_examples_apart(db, real_case, real) is real_case
        assert keep_examples_apart(db, example_case, example) is example_case
        assert keep_examples_apart(db, None, real) is None


def test_a_removal_that_meets_a_running_pipeline_is_asked_again(
    installed, factory, loaded, monkeypatch
) -> None:
    from sqlalchemy.exc import IntegrityError

    def busy(db, organization_id):
        raise IntegrityError("insert", {}, Exception("still referenced"))

    monkeypatch.setattr(removal, "remove_examples", busy)

    refused = installed.post("/api/v1/demo/remove", headers=csrf(installed))

    assert refused.status_code == 409
    assert refused.json()["code"] == "demo_busy"
    with factory() as db:
        assert count(db, models.Case) == 3


def test_what_real_work_uses_is_kept(installed, factory, objects, loaded) -> None:
    """A real case that cites the examples' procedure keeps it."""
    with factory() as db:
        shipped = db.scalar(
            select(models.ProcedureDocument).where(
                models.ProcedureDocument.storage_key == "procedures/shipped"
            )
        )
        db.add(
            models.ProcedureCitation(
                case_id=loaded["case"], procedure_document_id=shipped.id, conclusion="Conforme"
            )
        )
        db.commit()

    removed = installed.post("/api/v1/demo/remove", headers=csrf(installed)).json()

    assert removed["removed"]["procedures"] == 0
    assert "procedures/shipped" in objects


def test_the_examples_are_not_removed_while_they_load(
    installed, factory, loaded, monkeypatch
) -> None:
    from app import workers

    monkeypatch.setattr(workers.load_demonstration, "delay", lambda user_id: None)
    installed.post("/api/v1/demo/load", headers=csrf(installed))

    refused = installed.post("/api/v1/demo/remove", headers=csrf(installed))

    assert refused.status_code == 409
    assert refused.json()["code"] == "demo_load_running"
    with factory() as db:
        assert count(db, models.Case) == 3


def test_only_an_administrator_removes_the_examples(installed, factory, loaded) -> None:
    with factory() as db:
        db.scalar(select(models.User)).role = "operator"
        db.commit()

    assert installed.post("/api/v1/demo/remove", headers=csrf(installed)).status_code == 403
    with factory() as db:
        assert count(db, models.Case) == 3


def test_the_examples_of_another_organisation_stay(installed, factory, objects, loaded) -> None:
    with factory() as db:
        other = models.Organization(name="Autre", slug="autre")
        db.add(other)
        db.flush()
        case_type = models.CaseType(organization_id=other.id, name="Onboarding fournisseur")
        db.add(case_type)
        db.flush()
        theirs = models.Mailbox(
            organization_id=other.id,
            name="Démonstration Mailpit",
            email_address="fournisseurs@demo.mailpilot.fr",
            host="imap.invalid",
            username="demo",
            encrypted_password="",
            case_type_id=case_type.id,
            is_example=True,
        )
        db.add(theirs)
        db.flush()
        a_case(db, theirs, "SUP-2026-000009", objects)
        db.commit()

    installed.post("/api/v1/demo/remove", headers=csrf(installed))

    with factory() as db:
        assert count(db, models.Case) == 2
        assert "attachments/SUP-2026-000009.pdf" in objects
