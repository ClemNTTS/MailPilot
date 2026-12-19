"""Which AI engine an evaluation runs against: any provider the application supports.

The key never travels on the command line, where it would land in the shell history: it is
read from an environment variable, or the run borrows the engine an organization saved in
the application.
"""

from __future__ import annotations

import argparse
import os
import time
from collections.abc import Callable, Mapping
from typing import Any

from .. import ai_config, llm
from . import clock
from ..database import settings

KEY_VARIABLES = {
    "openai": "OPENAI_API_KEY",
    "mistral": "MISTRAL_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "gemini": "GEMINI_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
    "custom": "EVAL_API_KEY",
}


class EngineError(Exception):
    """The requested engine cannot be built from the arguments given."""


def add_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--provider",
        choices=["deterministic", *ai_config.providers()],
        default="deterministic",
        help="Moteur évalué. « deterministic » n'appelle aucune IA.",
    )
    parser.add_argument("--model", help="Modèle à évaluer, tel que le fournisseur le nomme.")
    parser.add_argument(
        "--base-url",
        help="Adresse du service. Par défaut celle du fournisseur ; requise pour « custom ».",
    )
    parser.add_argument("--ollama-url", help=argparse.SUPPRESS)  # earlier name of --base-url
    parser.add_argument(
        "--api-key-env",
        help="Variable d'environnement qui contient la clé "
        "(par défaut OPENAI_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY…).",
    )
    parser.add_argument(
        "--requests-per-minute",
        type=float,
        metavar="N",
        help="Cadence maximale, pour rester sous le quota du fournisseur (ex. 10 en offre gratuite).",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=4,
        help="Nouvelles tentatives quand le service répond « trop de requêtes » (défaut 4).",
    )
    parser.add_argument(
        "--organization",
        metavar="SLUG",
        help="Évalue le moteur enregistré dans l'application pour cette organisation, "
        "clé comprise. Remplace --provider ; --model peut le surcharger.",
    )


def throttled(
    post: Callable[..., Any],
    per_minute: float,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = clock.pause,
) -> Callable[..., Any]:
    """The same call, never more often than the provider's quota allows."""
    interval = 60.0 / per_minute
    last: list[float] = []

    def call(*args: Any, **kwargs: Any) -> Any:
        if last:
            wait = last[0] + interval - clock()
            if wait > 0:
                sleep(wait)
        last[:] = [clock()]
        return post(*args, **kwargs)

    return call


def paced[T](engine: T, args: argparse.Namespace) -> T:
    """Apply --requests-per-minute and --retries to a provider or a chat built for a run."""
    llm.busy_retries = args.retries
    llm.busy_max_wait = 65.0  # a per-minute quota needs up to a full minute to reopen
    if args.requests_per_minute and hasattr(engine, "post"):
        engine.post = throttled(engine.post, args.requests_per_minute)
    return engine


def resolve(
    args: argparse.Namespace, environ: Mapping[str, str] | None = None
) -> ai_config.AIConfig:
    """The engine to evaluate. Its ``kind`` is "deterministic" when no model is called."""
    environ = os.environ if environ is None else environ
    if args.organization:
        return _from_organization(args.organization, args.model)
    name = args.provider
    if name == "deterministic":
        return ai_config.AIConfig("deterministic", "deterministic", source="evaluation")
    known = ai_config.providers()[name]
    base_url = (args.base_url or args.ollama_url or known.base_url or "").rstrip("/")
    if name == "ollama" and not (args.base_url or args.ollama_url):
        base_url = "http://localhost:11434"
    if not base_url:
        raise EngineError(f"--base-url est requise pour --provider {name}.")
    # The two engines the project ships settings for keep working without --model.
    defaults = {"mistral": settings.mistral_model, "ollama": settings.ollama_model}
    model = args.model or defaults.get(name, "")
    if not model:
        raise EngineError(f"--model est requis pour --provider {name}.")
    variable = args.api_key_env or KEY_VARIABLES.get(name, "")
    key = environ.get(variable, "") if variable else ""
    if name == "mistral" and not key and not args.api_key_env:
        key = settings.mistral_api_key  # read from .env, as before
    if known.needs_key and not key:
        raise EngineError(
            f"La clé de {known.label} est attendue dans la variable d'environnement {variable}."
        )
    return ai_config.AIConfig(name, known.kind, base_url, model, key, source="evaluation")


def _from_organization(slug: str, model: str | None) -> ai_config.AIConfig:
    from dataclasses import replace

    from sqlalchemy import select

    from .. import models
    from ..database import SessionLocal

    with SessionLocal() as db:
        organization = db.scalar(
            select(models.Organization).where(models.Organization.slug == slug)
        )
        if not organization:
            raise EngineError(f"Organisation « {slug} » introuvable.")
        config = ai_config.for_organization(db, organization.id)
    if not config.usable:
        raise EngineError(
            f"L'organisation « {slug} » n'a pas de moteur d'IA utilisable ({config.label})."
        )
    return replace(config, model=model) if model else config
