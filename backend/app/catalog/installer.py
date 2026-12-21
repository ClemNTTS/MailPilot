from copy import deepcopy
from io import BytesIO
from uuid import uuid4

from docx import Document
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models
from ..office import detect
from ..storage import put
from .presets import COMMON_RESPONSES


def _document_bytes(template: dict) -> bytes:
    document = Document()
    document.add_heading(template["title"], level=1)
    for line in template.get("lines", []):
        document.add_paragraph(line)
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _supporting_content(
    db: Session,
    *,
    organization_id: str,
    case_type: models.CaseType,
    preset: dict,
) -> None:
    procedure_version = (
        db.scalar(
            select(func.max(models.ProcedureDocument.version)).where(
                models.ProcedureDocument.organization_id == organization_id,
                models.ProcedureDocument.name == f"Procédure — {preset['name']}",
            )
        )
        or 0
    ) + 1
    procedure = models.ProcedureDocument(
        organization_id=organization_id,
        name=f"Procédure — {preset['name']}",
        description="Procédure type installée depuis le catalogue MailPilot, à adapter.",
        filename=f"{preset['key']}-procedure.txt",
        mime_type="text/plain",
        storage_key=f"catalog/{organization_id}/{case_type.id}/procedure.txt",
        version=procedure_version,
        status="indexed",
        security_status="clean",
        security_detail="Contenu catalogue contrôlé.",
    )
    db.add(procedure)
    db.flush()
    # Like an upload under the same name: the previous version is no longer cited.
    db.query(models.ProcedureDocument).filter(
        models.ProcedureDocument.organization_id == organization_id,
        models.ProcedureDocument.name == procedure.name,
        models.ProcedureDocument.id != procedure.id,
        models.ProcedureDocument.status == "indexed",
    ).update({"status": "superseded"}, synchronize_session=False)
    procedure_text = (
        f"{preset['procedure']}\n\nDocuments attendus : "
        + ", ".join(preset["expected_documents"])
        + "\n\nContrôles de cohérence : "
        + " ".join(preset["coherence_rules"])
    )
    db.add(
        models.ProcedureChunk(
            procedure_document_id=procedure.id,
            content=procedure_text,
            page=1,
            section="Procédure catalogue",
            chunk_index=0,
            metadata_={
                "catalog_key": preset["key"],
                "case_type_id": case_type.id,
                "embedding_model": "catalog-static",
            },
        )
    )
    put(procedure.storage_key, procedure_text.encode(), "text/plain")

    template = preset.get("template")
    if not template:
        return
    data = _document_bytes(template)
    key = f"catalog/{organization_id}/{case_type.id}/template.docx"
    put(
        key,
        data,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    variables = detect(data, "docx")
    db.add(
        models.DocumentTemplate(
            organization_id=organization_id,
            name=template["name"],
            description=f"Template catalogue pour {preset['name']}.",
            file_type="docx",
            original_filename=f"{preset['key']}.docx",
            storage_key=key,
            detected_variables=variables,
            variable_mapping={variable: variable for variable in variables},
            version=case_type.version,
            status="draft",
            security_status="clean",
            security_detail="Template catalogue contrôlé.",
        )
    )


def response_templates(preset: dict) -> dict:
    """Common replies, overridden by the wording a preset provides for its own process."""
    return deepcopy({**COMMON_RESPONSES, **preset.get("responses", {})})


def install_preset(
    db: Session,
    *,
    organization_id: str,
    preset: dict,
    source: models.CaseType | None = None,
) -> models.CaseType:
    case_type_id = str(uuid4())
    case_type = models.CaseType(
        id=case_type_id,
        family_id=source.family_id if source else case_type_id,
        previous_version_id=source.id if source else None,
        organization_id=organization_id,
        name=preset["name"],
        description=preset["summary"],
        response_templates=response_templates(preset),
        # Only keys the case-type editor accepts: anything else makes the draft unsavable.
        # Expected documents and checks live in the procedure; the origin in catalog_key.
        decision_rules={},
        version=(source.version + 1) if source else 1,
        status="draft",
        is_active=False,
        catalog_key=preset["key"],
        catalog_version=preset["version"],
    )
    db.add(case_type)
    db.flush()
    for index, definition in enumerate(preset["fields"]):
        db.add(
            models.FieldDefinition(
                case_type_id=case_type.id,
                order_index=index,
                **deepcopy(definition),
            )
        )
    _supporting_content(
        db,
        organization_id=organization_id,
        case_type=case_type,
        preset=preset,
    )
    return case_type
