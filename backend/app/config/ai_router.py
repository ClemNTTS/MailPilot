import json
import re

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from redis import Redis
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai_config, embeddings, models
from ..api.dependencies import require, error
from ..database import get_db, settings, utcnow
from ..security import cipher
from ..services import audit
from . import ai_service
from .responses import (
    AICheckOut,
    AIModelsOut,
    AISettingsOut,
    AISettingsSavedOut,
    ModelPullRequestedOut,
)
from .router import get_or_create_settings

router = APIRouter(prefix="/api/v1/settings/ai", tags=["settings"])

MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$")


class AIProbe(BaseModel):
    """An engine to try before saving it. An omitted key means the stored one."""

    provider: str
    base_url: str | None = Field(default=None, max_length=500)
    api_key: str | None = Field(default=None, max_length=500)
    model: str | None = Field(default=None, max_length=200)


class AIChoice(BaseModel):
    provider: str | None = None  # None goes back to the deployment's environment
    base_url: str | None = Field(default=None, max_length=500)
    api_key: str | None = Field(default=None, max_length=500)
    model: str | None = Field(default=None, max_length=200)


class LocalModel(BaseModel):
    model: str = Field(max_length=200)
    base_url: str | None = Field(default=None, max_length=500)


def _pull_key(organization_id: str) -> str:
    return f"mailpilot:ai-pull:{organization_id}"


def pull_status(organization_id: str) -> dict | None:
    try:
        raw = Redis.from_url(settings.redis_url, socket_timeout=2).get(_pull_key(organization_id))
    except Exception:
        return None
    return json.loads(raw) if isinstance(raw, (bytes, str)) and raw else None


def set_pull_status(organization_id: str, model: str, status: str, detail: str = "") -> None:
    payload = {"model": model, "status": status, "detail": detail, "at": utcnow().isoformat()}
    Redis.from_url(settings.redis_url, socket_timeout=2).set(
        _pull_key(organization_id), json.dumps(payload), ex=86_400
    )


def _probe(body: AIProbe, row: models.OrganizationSettings) -> ai_config.AIConfig:
    known = ai_config.providers().get(body.provider)
    if not known:
        error("ai_provider_invalid", "Fournisseur d’IA inconnu", 422)
    base_url = known.base_url
    if known.custom_url and body.base_url:
        try:
            base_url = ai_service.validate_base_url(body.base_url)
        except ai_service.AIServiceError as exc:
            error("ai_base_url_invalid", str(exc), 422)
    if not base_url:
        error("ai_base_url_required", "Indiquez l’adresse du service", 422)
    api_key = body.api_key or ""
    if not api_key and row.ai_provider == body.provider:
        api_key = ai_config.decrypt_key(row)
    if not api_key and not row.ai_provider:
        # The deployment's own key, when the engine tried is the one it already runs.
        deployed = ai_config.from_environment()
        if deployed.provider == body.provider:
            api_key = deployed.api_key
    if known.needs_key and not api_key:
        error("ai_api_key_required", "Indiquez la clé d’API de ce fournisseur", 422)
    model = (body.model or "").strip()
    if model and not MODEL_NAME.match(model):
        error("ai_model_invalid", "Nom de modèle invalide", 422)
    return ai_config.AIConfig(
        body.provider, known.kind, base_url.rstrip("/"), model, api_key, "organization"
    )


def reindex_procedures(db: Session, organization_id: str) -> int:
    """Vectors from another model cannot be compared: rebuild them with the new one."""
    from ..workers import index_procedure

    documents = db.scalars(
        select(models.ProcedureDocument).where(
            models.ProcedureDocument.organization_id == organization_id,
            models.ProcedureDocument.status == "indexed",
        )
    ).all()
    for document in documents:
        index_procedure.delay(document.id)
    return len(documents)


def _current(db: Session, user: models.User) -> dict:
    row = get_or_create_settings(db, user.organization_id)
    config = ai_config.for_organization(db, user.organization_id)
    return {
        "provider": config.provider,
        "base_url": config.base_url,
        "model": config.model,
        "label": config.label,
        "usable": config.usable,
        # False means incoming e-mails cannot be processed at all.
        "ready": config.usable or config.kind == "deterministic",
        "source": config.source,
        "has_api_key": bool(config.api_key),
        "embedding_model": embeddings.provider(config).model,
        # EXTRACTION_PROVIDER=deterministic overrides any choice made here.
        "locked_by_environment": config.kind == "deterministic",
        "stored_provider": row.ai_provider,
    }


@router.get("", response_model=AISettingsOut)
def read_ai_settings(
    user: models.User = Depends(require("settings.manage")), db: Session = Depends(get_db)
) -> dict:
    return {
        "current": _current(db, user),
        "providers": [
            {
                "id": key,
                "label": item.label,
                "local": item.kind == ai_config.OLLAMA_KIND,
                "needs_key": item.needs_key,
                "custom_url": item.custom_url,
                "base_url": item.base_url,
            }
            for key, item in ai_config.providers().items()
        ],
        "local_suggestions": ai_service.LOCAL_SUGGESTIONS,
        "pull": pull_status(user.organization_id),
    }


# exclude_unset: only a local engine tells the size of a model; elsewhere there is no key.
@router.post("/models", response_model=AIModelsOut, response_model_exclude_unset=True)
def list_ai_models(
    body: AIProbe,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    config = _probe(body, get_or_create_settings(db, user.organization_id))
    try:
        return {"models": ai_service.list_models(config)}
    except ai_service.AIServiceError as exc:
        error("ai_provider_unreachable", str(exc), 502)


@router.post("/test", response_model=AICheckOut)
def test_ai_engine(
    body: AIProbe,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    config = _probe(body, get_or_create_settings(db, user.organization_id))
    if not config.model:
        error("ai_model_required", "Choisissez un modèle", 422)
    try:
        return ai_service.check(config)
    except ai_service.AIServiceError as exc:
        error("ai_provider_unreachable", str(exc), 502)


@router.put("", response_model=AISettingsSavedOut)
def save_ai_settings(
    body: AIChoice,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    row = get_or_create_settings(db, user.organization_id)
    before = {"provider": row.ai_provider, "model": row.ai_model}
    vectors_before = embeddings.provider(ai_config.for_organization(db, user.organization_id)).model
    if body.provider is None:
        row.ai_provider = row.ai_base_url = row.ai_model = row.ai_api_key_encrypted = None
    else:
        config = _probe(AIProbe(**{**body.model_dump(), "provider": body.provider}), row)
        if not config.model:
            error("ai_model_required", "Choisissez un modèle", 422)
        known = ai_config.providers()[config.provider]
        row.ai_provider = config.provider
        row.ai_base_url = config.base_url if known.custom_url else None
        row.ai_model = config.model
        row.ai_api_key_encrypted = (
            cipher().encrypt(config.api_key.encode()).decode() if config.api_key else None
        )
    audit(
        db,
        user.organization_id,
        "ai_settings_updated",
        "organization_settings",
        row.id,
        "Moteur d’IA modifié",
        user_id=user.id,
        before=before,
        after={"provider": row.ai_provider, "model": row.ai_model},
    )
    db.commit()
    reindexed = 0
    if (
        embeddings.provider(ai_config.for_organization(db, user.organization_id)).model
        != vectors_before
    ):
        reindexed = reindex_procedures(db, user.organization_id)
    return {"current": _current(db, user), "procedures_reindexed": reindexed}


@router.post("/local-models", response_model=ModelPullRequestedOut)
def download_local_model(
    body: LocalModel,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    if not MODEL_NAME.match(body.model.strip()):
        error("ai_model_invalid", "Nom de modèle invalide", 422)
    base_url = ai_config.providers()["ollama"].base_url
    if body.base_url:
        try:
            base_url = ai_service.validate_base_url(body.base_url)
        except ai_service.AIServiceError as exc:
            error("ai_base_url_invalid", str(exc), 422)
    from ..workers import pull_local_model

    model = body.model.strip()
    set_pull_status(user.organization_id, model, "running")
    pull_local_model.delay(user.organization_id, base_url, model)
    audit(
        db,
        user.organization_id,
        "ai_local_model_requested",
        "organization_settings",
        get_or_create_settings(db, user.organization_id).id,
        f"Téléchargement du modèle local {model} demandé",
        user_id=user.id,
    )
    db.commit()
    return {"pull": pull_status(user.organization_id)}
