"""French, human-readable rendering of the evidence attached to an incident."""

import json
from datetime import date, datetime
from typing import Any

# Technical identifiers: useful to the code, noise for the person reading the incident.
HIDDEN_KEYS = {"validation_id", "attachment_id", "step_id", "email_id", "mailbox_id", "id"}

LABELS: dict[str, str] = {
    "title": "Contrôle",
    "rule_key": "Règle",
    "value": "Valeur",
    "field_type": "Type de champ",
    "confidence": "Confiance",
    "high_confidence_threshold": "Seuil de confiance élevée",
    "human_review_threshold": "Seuil de revue humaine",
    "missing": "Informations manquantes",
    "attachments": "Pièces concernées",
    "infected_files": "Fichiers infectés",
    "filename": "Pièce",
    "status": "État",
    "attempts": "Tentatives",
    "error": "Erreur",
    "subject": "Objet",
    "mailbox_name": "Boîte",
    "provider": "Fournisseur",
    "expires_on": "Date d’expiration",
    "days_left": "Jours restants",
    "received_at": "Reçu le",
    "external_reference": "Référence du dossier",
    "patterns_checked": "Recherche d’instructions cachées effectuée",
    "content_used_as_instruction": "Contenu suivi comme une instruction",
}

VALUE_LABELS: dict[str, dict[str, str]] = {
    "provider": {"microsoft": "Microsoft", "gmail": "Google"},
    "status": {
        "failed": "Échec",
        "unreadable": "Illisible",
        "quarantined": "En quarantaine",
        "extraction_failed": "Extraction en échec",
        "blocked": "Bloqué",
    },
}

RATIO_KEYS = {"confidence", "high_confidence_threshold", "human_review_threshold"}


def _humanise(key: str) -> str:
    text = key.replace("_", " ").replace("-", " ").strip()
    return text[:1].upper() + text[1:] if text else key


def _label(key: str) -> str:
    return LABELS.get(key) or _humanise(key)


def _moment(value: str) -> str | None:
    try:
        if len(value) == 10:
            return f"{date.fromisoformat(value):%d/%m/%Y}"
        return f"{datetime.fromisoformat(value):%d/%m/%Y %H:%M}"
    except ValueError:
        return None


def _scalar(key: str, value: Any) -> str:
    if isinstance(value, bool):
        return "Oui" if value else "Non"
    if key in RATIO_KEYS and isinstance(value, int | float) and 0 <= value <= 1:
        return f"{round(value * 100)} %"
    if isinstance(value, str):
        if key in {"expires_on", "received_at"} or key.endswith(("_at", "_on")):
            return _moment(value) or value
        return VALUE_LABELS.get(key, {}).get(value, value)
    if isinstance(value, dict):
        named = value.get("filename") or value.get("name") or value.get("label")
        if isinstance(named, str) and named:
            return named
        return json.dumps(value, ensure_ascii=False, default=str)
    if isinstance(value, list | tuple):
        return ", ".join(_scalar(key, item) for item in value)
    return str(value)


def _empty(value: Any) -> bool:
    return value is None or value == "" or value == [] or value == {}


def evidence_lines(evidence: dict[str, Any] | None) -> list[dict[str, str]]:
    """One line per piece of evidence. Nested objects are flattened one level; nothing is
    added that the evidence does not already hold."""
    lines: list[dict[str, str]] = []
    for key, value in (evidence or {}).items():
        key = str(key)
        if key in HIDDEN_KEYS or _empty(value):
            continue
        if isinstance(value, dict):
            for child, inner in value.items():
                child = str(child)
                if child in HIDDEN_KEYS or _empty(inner):
                    continue
                lines.append(
                    {"label": f"{_label(key)} · {_label(child)}", "value": _scalar(child, inner)}
                )
            continue
        lines.append({"label": _label(key), "value": _scalar(key, value)})
    return lines
