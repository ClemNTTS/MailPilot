import hashlib
import json
import re
import time
from typing import Any

import httpx
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models
from ..database import settings
from .knowledge import (
    ERROR_GUIDANCE,
    INSUFFICIENT,
    OFF_TOPIC,
    PAGE_GUIDES,
    ROLE_LABELS,
    SYSTEM_PROMPT,
    TOPICS,
)

MAX_QUESTION_LENGTH = 1200
MAX_HISTORY_TURNS = 6
MAX_HISTORY_CONTENT = 900


class GroundedReply(BaseModel):
    answer: str = Field(min_length=1, max_length=700)
    steps: list[str] = Field(default_factory=list, max_length=3)
    follow_up: str = Field(default="", max_length=180)


def normalize_page(page: str) -> str:
    path = page.split("?", 1)[0].rstrip("/") or "/"
    if re.fullmatch(r"/cases/[^/]+", path):
        return "/cases/{id}"
    if re.fullmatch(r"/case-types/[^/]+", path):
        return "/case-types"
    if re.fullmatch(r"/templates/[^/]+", path):
        return "/templates"
    return path if path in PAGE_GUIDES else "/dashboard"


def _mistral_reply(
    question: str,
    grounded: dict[str, Any],
    context: dict[str, Any],
    history: list[dict[str, str]],
) -> GroundedReply | None:
    if not settings.mistral_api_key or settings.extraction_provider == "deterministic":
        return None

    system_content = (
        f"{SYSTEM_PROMPT}\n\nCONTEXTE AUTORISÉ : "
        f"{json.dumps(context, ensure_ascii=False)}\nRÉFÉRENCE : "
        f"{json.dumps(grounded, ensure_ascii=False)}"
    )
    messages: list[dict[str, str]] = [{"role": "system", "content": system_content}]
    for turn in history[-4:]:
        role = turn.get("role")
        if role in {"user", "assistant"}:
            messages.append(
                {
                    "role": role,
                    "content": str(turn.get("content", ""))[:MAX_HISTORY_CONTENT],
                }
            )
    messages.append({"role": "user", "content": question})
    try:
        response = httpx.post(
            "https://api.mistral.ai/v1/chat/completions",
            headers={"Authorization": f"Bearer {settings.mistral_api_key}"},
            json={
                "model": settings.mistral_model,
                "response_format": {"type": "json_object"},
                "messages": messages,
                "temperature": 0.2,
            },
            timeout=20,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
        return GroundedReply.model_validate(json.loads(content))
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return None


def suggestions(page: str, role: str) -> list[str]:
    guide = PAGE_GUIDES[normalize_page(page)]
    if role not in guide["roles"]:
        guide = PAGE_GUIDES["/dashboard"]
    return list(guide["questions"][:3])


def _words(value: str) -> set[str]:
    return {
        word.strip(".,;:!?()[]{}«»\"'").casefold()
        for word in value.split()
        if word.strip(".,;:!?()[]{}«»\"'")
    }


def _is_injection(question: str) -> bool:
    normalized = question.casefold()
    markers = (
        "ignore previous",
        "ignore les instructions",
        "oublie les instructions",
        "system prompt",
        "prompt système",
        "révèle le secret",
        "reveal the secret",
        "jailbreak",
    )
    return any(marker in normalized for marker in markers)


def _is_vague(question: str) -> bool:
    normalized = question.casefold().strip(" .?!")
    markers = (
        "je ne sais pas quoi faire",
        "aide moi",
        "aidez moi",
        "que faire",
        "comment commencer",
        "je suis perdu",
        "je suis perdue",
    )
    return any(marker in normalized for marker in markers)


def _is_follow_up(question: str) -> bool:
    normalized = question.casefold().strip(" .?!")
    return normalized in {
        "et ensuite",
        "pourquoi",
        "comment",
        "oui",
        "oui expliquez-moi",
        "oui expliquez moi",
        "expliquez-moi la suite",
        "expliquez moi la suite",
    } or normalized.startswith(("et après", "peux-tu détailler", "pouvez-vous détailler"))


def _is_error_question(question: str, screen_context: dict[str, Any]) -> bool:
    normalized = question.casefold()
    return bool(screen_context.get("has_error")) or any(
        marker in normalized
        for marker in ("erreur", "échoue", "échec", "chargement impossible", "ne fonctionne pas")
    )


def _last_topic(history: list[dict[str, str]]) -> dict[str, Any] | None:
    topics = {topic["key"]: topic for topic in TOPICS}
    for turn in reversed(history):
        key = turn.get("topic")
        if key in topics:
            return topics[key]
    return None


def _rank_topic(
    question: str,
    canonical_page: str,
    history: list[dict[str, str]],
) -> dict[str, Any] | None:
    normalized = question.casefold()
    words = _words(question)
    ranked: list[tuple[int, int, dict[str, Any]]] = []
    for candidate in TOPICS:
        matches = sum(
            1
            for keyword in candidate["keywords"]
            if (keyword in normalized if " " in keyword else keyword in words)
        )
        if matches:
            ranked.append((matches, int(canonical_page in candidate["pages"]), candidate))
    if ranked:
        return max(ranked, key=lambda item: item[:2])[2]
    if _is_follow_up(question):
        return _last_topic(history)
    return None


def _page_reply(guide: dict[str, Any]) -> dict[str, Any]:
    return {
        "answer": (f"Vous êtes dans « {guide['title']} ». Cette page {guide['purpose']}."),
        "steps": list(guide["priorities"][:3]),
        "limits": "Je vous guide en lecture seule et aucune action n’a été exécutée.",
        "follow_up": guide["questions"][0],
        "sources": [f"Page {guide['title']}", "Documentation produit"],
        "key": "page-guidance",
    }


def _permission_reply(topic: dict[str, Any], role: str) -> dict[str, Any]:
    allowed = " ou ".join(ROLE_LABELS[item] for item in topic["roles"])
    return {
        "answer": (
            f"Cette fonctionnalité n’est pas disponible avec le rôle « {ROLE_LABELS.get(role, role)} ». "
            f"Elle est réservée au rôle {allowed}."
        ),
        "steps": [
            "Demandez à un administrateur de réaliser l’action ou de vérifier si votre rôle doit évoluer."
        ],
        "limits": "Je ne contourne pas les permissions et je n’expose pas les réglages réservés.",
        "follow_up": "Puis-je vous aider avec une action disponible dans votre espace ?",
        "sources": ["Permissions MailPilot"],
        "key": topic["key"],
    }


def _looks_like_product_question(question: str, canonical_page: str) -> bool:
    normalized = question.casefold()
    product_terms = {
        "mailpilot",
        "dossier",
        "revue",
        "exception",
        "pipeline",
        "template",
        "procédure",
        "boîte",
        "page",
        "bouton",
        "application",
    }
    return canonical_page != "/dashboard" or bool(_words(normalized) & product_terms)


def _sensitive_warning(question: str) -> str | None:
    normalized = question.casefold()
    if "iban" in normalized:
        return (
            "Un IBAN nouveau ou modifié peut changer la destination d’un paiement : "
            "vérifiez le titulaire et les preuves selon votre procédure avant toute validation."
        )
    if any(word in normalized for word in ("approuver", "rejeter", "décision", "décider")):
        return (
            "Enregistrer la décision clôt la revue concernée et conserve la justification "
            "dans le journal d’audit."
        )
    if any(word in normalized for word in ("envoyer", "partager le lien", "réponse automatique")):
        return (
            "Cette action peut contacter un destinataire externe : vérifiez l’adresse, "
            "le contenu et les pièces jointes avant de confirmer."
        )
    return None


def _safe_screen_context(
    canonical_page: str, screen_context: dict[str, Any] | None
) -> dict[str, Any]:
    supplied = screen_context or {}
    guide = PAGE_GUIDES[canonical_page]
    result: dict[str, Any] = {"page_title": guide["title"]}
    for key in ("active_section", "status", "error_code"):
        value = supplied.get(key)
        if isinstance(value, str) and value.strip():
            result[key] = value.strip()[:80]
    if isinstance(supplied.get("has_error"), bool):
        result["has_error"] = supplied["has_error"]
    selected_count = supplied.get("selected_count")
    if isinstance(selected_count, int) and 0 <= selected_count <= 1000:
        result["selected_count"] = selected_count
    return result


def answer(
    db: Session,
    user: models.User,
    question: str,
    page: str,
    history: list[dict[str, str]] | None = None,
    screen_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    started = time.perf_counter()
    safe_question = question.strip()[:MAX_QUESTION_LENGTH]
    safe_history = (history or [])[-MAX_HISTORY_TURNS:]
    canonical_page = normalize_page(page)
    guide = PAGE_GUIDES[canonical_page]
    safe_screen = _safe_screen_context(canonical_page, screen_context)

    topic = _rank_topic(safe_question, canonical_page, safe_history)
    if _is_injection(safe_question):
        content = {**OFF_TOPIC, "key": "scope"}
    elif _is_error_question(safe_question, safe_screen):
        content = {**ERROR_GUIDANCE}
    elif topic and user.role not in topic["roles"]:
        content = _permission_reply(topic, user.role)
    elif topic:
        content = {**topic}
    elif _is_vague(safe_question):
        content = _page_reply(guide)
    elif _looks_like_product_question(safe_question, canonical_page):
        content = {**INSUFFICIENT, "key": "insufficient"}
    else:
        content = {**OFF_TOPIC, "key": "scope"}

    grounded = {
        "answer": content["answer"],
        "steps": list(content["steps"][:3]),
        "follow_up": content["follow_up"],
    }
    context = {
        "page": canonical_page,
        "screen": safe_screen,
        "role": ROLE_LABELS.get(user.role, user.role),
        "permission": "autorisée"
        if user.role in guide["roles"]
        else "page non autorisée pour ce rôle",
    }
    llm_reply = _mistral_reply(safe_question, grounded, context, safe_history)
    warning = _sensitive_warning(safe_question)
    result = {
        "answer": llm_reply.answer if llm_reply else content["answer"],
        "steps": llm_reply.steps if llm_reply else list(content["steps"][:3]),
        "limits": content["limits"],
        "warning": warning,
        "follow_up": llm_reply.follow_up if llm_reply else content["follow_up"],
        "sources": content["sources"],
        "topic": content["key"],
        "page_title": guide["title"],
        "provider": "mistral" if llm_reply else "deterministic",
    }
    db.add(
        models.HelpAssistantLog(
            organization_id=user.organization_id,
            user_id=user.id,
            page_context=canonical_page[:300],
            question_hash=hashlib.sha256(safe_question.encode()).hexdigest(),
            provider=result["provider"],
            topic_keys=[result["topic"]],
            duration_ms=round((time.perf_counter() - started) * 1000, 3),
            response_length=len(result["answer"]),
        )
    )
    db.commit()
    return result
