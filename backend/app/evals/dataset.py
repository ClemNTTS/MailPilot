import json
from pathlib import Path

from pydantic import BaseModel, Field, model_validator

from ..catalog.presets import CATALOG

DATASETS = Path(__file__).parent / "datasets"


class EvalCase(BaseModel):
    id: str = Field(min_length=1)
    title: str
    tags: list[str] = Field(default_factory=list)
    text: str = Field(min_length=1)
    # ``None`` means the value is absent from the text and must not be produced.
    expected: dict[str, str | None]


class EvalDataset(BaseModel):
    name: str
    case_type: str
    version: int = 1
    description: str = ""
    cases: list[EvalCase] = Field(min_length=1)

    @model_validator(mode="after")
    def _consistent(self) -> "EvalDataset":
        keys = set(self.field_types())
        seen: set[str] = set()
        for case in self.cases:
            if case.id in seen:
                raise ValueError(f"Identifiant de cas dupliqué : {case.id}")
            seen.add(case.id)
            if set(case.expected) != keys:
                raise ValueError(
                    f"{case.id} : les champs attendus doivent être exactement {sorted(keys)}"
                )
        return self

    def _preset(self) -> dict:
        preset = next((item for item in CATALOG if item["key"] == self.case_type), None)
        if preset is None:
            raise ValueError(f"Type de dossier inconnu du catalogue : {self.case_type}")
        return preset

    def field_types(self) -> dict[str, str]:
        return {field["key"]: field["field_type"] for field in self._preset()["fields"]}

    def schema_for_provider(self) -> dict[str, dict[str, str]]:
        """Same shape as the schema the production pipeline sends to the provider."""
        return {
            field["key"]: {"description": field["description"], "type": field["field_type"]}
            for field in self._preset()["fields"]
        }

    def automatic_threshold(self) -> float:
        return float(self._preset().get("thresholds", {}).get("automatic", 0.9))


def available_datasets() -> list[str]:
    return sorted(path.stem for path in DATASETS.glob("*.json"))


def load_dataset(name_or_path: str) -> EvalDataset:
    path = Path(name_or_path)
    if not path.is_file():
        path = DATASETS / f"{name_or_path}.json"
    if not path.is_file():
        raise FileNotFoundError(
            f"Jeu d'évaluation introuvable : {name_or_path}. "
            f"Disponibles : {', '.join(available_datasets())}"
        )
    return EvalDataset.model_validate(json.loads(path.read_text(encoding="utf-8")))
