"""Take the examples away: what they brought, and nothing a person made.

What goes: the inbox the application marked as the examples', the cases that came from it
with everything the pipeline hung on them, and the procedure and document templates the
loader imported, as long as they still are the shipped files and no real case uses them.
What stays: the journal. Its lines about a removed case stay, without the link to it.
"""

import hashlib
import logging
from collections.abc import Sequence
from typing import Any

from sqlalchemy import Table, delete, select, update
from sqlalchemy.orm import Session

from .. import models, storage
from ..database import Base
from .loader import DATA

logger = logging.getLogger(__name__)

PROCEDURE_NAME = "Contrôle onboarding fournisseur"
TEMPLATE_PREFIX = "Fiche fournisseur démo"

# Rows that outlive what they point to: the pointer is emptied, the row is kept.
KEPT = {"audit_events"}


def purge(db: Session, table: Table, ids: Sequence[str]) -> None:
    """Delete rows and, before them, every row that points to them.

    Follows the foreign keys of the model as they are today: a table added tomorrow that
    points to a case is taken along without being named here.
    """
    if not ids:
        return
    for child in Base.metadata.tables.values():
        for key in child.foreign_keys:
            if key.column.table is not table or key.column.name != "id" or child is table:
                continue
            pointer = key.parent
            if child.name in KEPT:
                db.execute(update(child).where(pointer.in_(ids)).values({pointer.name: None}))
            else:
                purge(db, child, list(db.scalars(select(child.c.id).where(pointer.in_(ids)))))
    db.execute(delete(table).where(table.c.id.in_(ids)))


def _shipped(paths: Sequence[str]) -> set[str]:
    return {hashlib.sha256((DATA / path).read_bytes()).hexdigest() for path in paths}


def _still_shipped(storage_key: str, shipped: set[str]) -> bool:
    """Whether the stored file is, byte for byte, one the examples came with."""
    try:
        return hashlib.sha256(storage.get(storage_key)).hexdigest() in shipped
    except Exception:
        # Unreadable: nothing says it is ours to delete.
        return False


def _unused(db: Session, table: Table, item_id: str) -> bool:
    """No row left that points to it, chunks of a procedure apart."""
    for child in Base.metadata.tables.values():
        if child.name in {"procedure_chunks"}:
            continue
        for key in child.foreign_keys:
            if key.column.table is table and key.column.name == "id":
                if db.scalar(select(child.c.id).where(key.parent == item_id).limit(1)):
                    return False
    return True


def remove_examples(db: Session, organization_id: str) -> tuple[dict[str, int], list[str]]:
    """Remove the examples of one organisation. Returns what went, and the stored files to
    delete once the caller has committed (see ``forget_documents``). Does not commit."""

    def column(of: Any, *where: Any) -> list[str]:
        return list(db.scalars(select(of).where(*where)))

    mailboxes = column(
        models.Mailbox.id,
        models.Mailbox.organization_id == organization_id,
        models.Mailbox.is_example.is_(True),
    )
    cases = column(models.Case.id, models.Case.mailbox_id.in_(mailboxes))
    emails = column(
        models.EmailMessage.id,
        models.EmailMessage.case_id.in_(cases) | models.EmailMessage.mailbox_id.in_(mailboxes),
    )
    attached = column(
        models.Attachment.storage_key,
        # Also what a message of this inbox carried into a case of another one.
        models.Attachment.case_id.in_(cases) | models.Attachment.email_message_id.in_(emails),
    )
    keys = attached + column(
        models.GeneratedDocument.storage_key, models.GeneratedDocument.case_id.in_(cases)
    )
    # From the inbox down: its cases, their messages, and whatever hangs on those.
    purge(db, Base.metadata.tables["mailboxes"], mailboxes)

    removed = {"cases": len(cases), "emails": len(emails), "documents": len(attached)}
    brought: tuple[tuple[str, Any, Any, set[str]], ...] = (
        (
            "procedures",
            models.ProcedureDocument,
            models.ProcedureDocument.name == PROCEDURE_NAME,
            _shipped(["procedure-controle-fournisseur.txt"]),
        ),
        (
            "templates",
            models.DocumentTemplate,
            models.DocumentTemplate.name.startswith(TEMPLATE_PREFIX),
            _shipped([f"templates/fiche-fournisseur.{kind}" for kind in ("docx", "pptx", "xlsx")]),
        ),
    )
    for label, kind, named, shipped in brought:
        removed[label] = 0
        for item in db.scalars(
            select(kind).where(kind.organization_id == organization_id, named)
        ).all():
            table = Base.metadata.tables[kind.__tablename__]
            if _still_shipped(item.storage_key, shipped) and _unused(db, table, item.id):
                keys.append(item.storage_key)
                purge(db, table, [item.id])
                removed[label] += 1
    db.expire_all()
    # Stored files are named after their content: another version of a template, or a
    # person's own import of the same file, may still read the one a removed row had.
    for kind in (
        models.Attachment,
        models.GeneratedDocument,
        models.ProcedureDocument,
        models.DocumentTemplate,
    ):
        keys = [key for key in keys if key not in set(column(kind.storage_key))]
    return removed, keys


def forget_documents(keys: Sequence[str]) -> None:
    """After the commit: delete the stored files of what was removed. Best effort: a file
    left behind is unreachable from the application and costs only its size."""
    # A document the retention already deleted has no key left.
    for key in filter(None, keys):
        try:
            storage.delete(key)
        except Exception:
            logger.warning("Example document left in the store: %s", key)
