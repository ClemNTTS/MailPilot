from dataclasses import dataclass
from typing import Generic, TypeVar

from sqlalchemy.orm import Session

from .. import models

ModelT = TypeVar("ModelT")


@dataclass(frozen=True)
class ResourceScope(Generic[ModelT]):
    item: ModelT | None
    organization_id: str | None

    @property
    def found(self) -> bool:
        return self.item is not None


class ResourceRepository:
    """Resolve direct and case-owned resources through one tenant boundary."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def scoped(self, model: type[ModelT], item_id: str) -> ResourceScope[ModelT]:
        item = self.db.get(model, item_id)
        if item is None:
            return ResourceScope(item=None, organization_id=None)
        organization_id = getattr(item, "organization_id", None)
        case_id = getattr(item, "case_id", None)
        if organization_id is None and case_id:
            case = self.db.get(models.Case, case_id)
            organization_id = case.organization_id if case else None
        return ResourceScope(item=item, organization_id=organization_id)
