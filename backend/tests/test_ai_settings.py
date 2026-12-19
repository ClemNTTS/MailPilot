from typing import Any

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import ai, ai_config, llm, models
from app.config import ai_service
from app.config.ai_router import AIChoice, AIProbe, _probe, read_ai_settings, save_ai_settings
from app.database import Base, settings


class Reply:
    def __init__(self, body: Any, status: int = 200, text: str = "") -> None:
        self.body, self.status_code, self.text = body, status, text

    def json(self) -> Any:
        return self.body

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            request = httpx.Request("POST", "https://service.test")
            raise httpx.HTTPStatusError(
                "error", request=request, response=httpx.Response(self.status_code, request=request)
            )


def completion(content: str) -> Reply:
    return Reply(
        {
            "choices": [{"message": {"content": content}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        }
    )


@pytest.fixture
def db(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    monkeypatch.setattr(settings, "extraction_provider", "auto")
    monkeypatch.setattr(settings, "mistral_api_key", "")
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def admin(db: Session, slug: str = "acme") -> models.User:
    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    user = models.User(
        organization_id=organization.id,
        email=f"admin@{slug}.example",
        full_name="Admin",
        password_hash="x",
        role="admin",
    )
    db.add(user)
    db.commit()
    return user


def test_without_a_choice_the_environment_decides(db: Session, monkeypatch) -> None:
    user = admin(db)
    assert ai_config.for_organization(db, user.organization_id).kind == "none"
    monkeypatch.setattr(settings, "mistral_api_key", "env-key")
    config = ai_config.for_organization(db, user.organization_id)
    assert (config.provider, config.source, config.api_key) == ("mistral", "environment", "env-key")
    assert isinstance(ai.real_provider(config), ai.OpenAICompatibleProvider)


def test_saved_choice_is_encrypted_scoped_and_never_returned(db: Session) -> None:
    user, other = admin(db), admin(db, "globex")
    saved = save_ai_settings(
        AIChoice(provider="openai", api_key="sk-secret", model="gpt-test"), user, db
    )
    assert saved["current"]["has_api_key"] and "sk-secret" not in str(saved)
    row = ai_config.stored(db, user.organization_id)
    assert row.ai_api_key_encrypted and "sk-secret" not in row.ai_api_key_encrypted
    config = ai_config.for_organization(db, user.organization_id)
    assert (config.base_url, config.model, config.api_key, config.source) == (
        "https://api.openai.com/v1",
        "gpt-test",
        "sk-secret",
        "organization",
    )
    assert "sk-secret" not in repr(config)
    assert ai_config.for_organization(db, other.organization_id).kind == "none"
    assert "sk-secret" not in str(read_ai_settings(user, db))


def test_key_is_kept_when_only_the_model_changes_and_dropped_on_reset(db: Session) -> None:
    user = admin(db)
    save_ai_settings(AIChoice(provider="mistral", api_key="k1", model="small"), user, db)
    save_ai_settings(AIChoice(provider="mistral", model="large"), user, db)
    config = ai_config.for_organization(db, user.organization_id)
    assert (config.model, config.api_key) == ("large", "k1")
    save_ai_settings(AIChoice(provider=None), user, db)
    row = ai_config.stored(db, user.organization_id)
    assert row.ai_provider is None and row.ai_api_key_encrypted is None


def test_a_stored_key_is_not_reused_for_another_provider(db: Session) -> None:
    user = admin(db)
    save_ai_settings(AIChoice(provider="mistral", api_key="k1", model="small"), user, db)
    row = ai_config.stored(db, user.organization_id)
    with pytest.raises(Exception) as caught:
        _probe(AIProbe(provider="openai", model="gpt-test"), row)
    assert "clé" in str(getattr(caught.value, "detail", caught.value))


def test_deterministic_environment_overrides_any_choice(db: Session, monkeypatch) -> None:
    user = admin(db)
    save_ai_settings(AIChoice(provider="openai", api_key="k", model="gpt-test"), user, db)
    monkeypatch.setattr(settings, "extraction_provider", "deterministic")
    config = ai_config.for_organization(db, user.organization_id)
    assert config.kind == "deterministic"
    with ai_config.use(config):
        assert isinstance(ai.extraction_provider(), ai.DeterministicProvider)
        assert llm.structured_chat() is None


def test_active_engine_is_scoped_to_the_block(db: Session) -> None:
    local = ai_config.AIConfig("ollama", ai_config.OLLAMA_KIND, "http://ollama:11434", "tiny")
    with ai_config.use(local):
        assert isinstance(ai.real_provider(), ai.OllamaProvider)
        assert isinstance(llm.structured_chat(), llm.OllamaChat)
    assert ai.real_provider() is None


def test_custom_service_needs_a_valid_address(db: Session) -> None:
    row = ai_config.stored(db, admin(db).organization_id)
    row = row or models.OrganizationSettings(organization_id="x")
    for address in ("", "ftp://host/v1", "javascript:alert(1)"):
        with pytest.raises(Exception):
            _probe(AIProbe(provider="custom", base_url=address, model="m"), row)
    config = _probe(AIProbe(provider="custom", base_url="http://vllm:8000/v1/", model="m"), row)
    assert config.base_url == "http://vllm:8000/v1" and config.api_key == ""


def test_openai_format_call_sends_key_model_and_json_mode() -> None:
    calls: list[dict[str, Any]] = []

    def post(url: str, **kwargs: Any) -> Reply:
        calls.append({"url": url, **kwargs})
        return completion('{"document_type": "invoice"}')

    config = ai_config.AIConfig("openai", "openai", "https://api.openai.com/v1", "gpt-test", "k")
    result = llm.OpenAICompatibleChat(config, post).complete("système", "question", {"a": 1})
    assert result.data == {"document_type": "invoice"} and result.metrics["tokens"] == 15
    call = calls[0]
    assert call["url"] == "https://api.openai.com/v1/chat/completions"
    assert call["headers"] == {"Authorization": "Bearer k"}
    assert call["json"]["model"] == "gpt-test"
    assert call["json"]["response_format"] == {"type": "json_object"}


def test_a_model_that_rejects_temperature_is_retried_without_it() -> None:
    payloads: list[dict[str, Any]] = []

    def post(url: str, **kwargs: Any) -> Reply:
        payloads.append(dict(kwargs["json"]))
        if "temperature" in kwargs["json"]:
            return Reply({}, 400, "Unsupported value: 'temperature'")
        return completion("{}")

    config = ai_config.AIConfig("openai", "openai", "https://api.openai.com/v1", "o-model", "k")
    llm.chat_completion(post, config, [{"role": "user", "content": "x"}])
    assert "temperature" in payloads[0] and "temperature" not in payloads[1]


def test_model_list_keeps_chat_models_only_and_explains_a_refused_key() -> None:
    config = ai_config.AIConfig("openai", "openai", "https://api.openai.com/v1", "", "k")
    listing = Reply({"data": [{"id": "gpt-b"}, {"id": "text-embedding-3"}, {"id": "gpt-a"}]})
    assert ai_service.list_models(config, lambda *a, **k: listing) == [
        {"id": "gpt-a"},
        {"id": "gpt-b"},
    ]
    with pytest.raises(ai_service.AIServiceError, match="refusé la clé"):
        ai_service.list_models(config, lambda *a, **k: Reply({}, 401))


def test_local_model_list_reports_installed_models_with_their_size() -> None:
    config = ai_config.AIConfig("ollama", ai_config.OLLAMA_KIND, "http://ollama:11434", "")
    tags = Reply({"models": [{"name": "qwen2.5:7b", "size": 4_700_000_000}]})
    assert ai_service.list_models(config, lambda *a, **k: tags) == [
        {"id": "qwen2.5:7b", "size_gb": 4.7}
    ]


def test_connection_check_reports_whether_the_model_understood() -> None:
    class Chat:
        def __init__(self, answer: str) -> None:
            self.answer = answer

        def complete(self, system: str, user: str, schema: dict) -> llm.ChatResult:
            return llm.ChatResult({"document_type": self.answer}, {"duration_ms": 12})

    config = ai_config.AIConfig("openai", "openai", "https://x/v1", "m", "k")
    assert ai_service.check(config, Chat("invoice"))["understood"] is True
    assert ai_service.check(config, Chat("other"))["understood"] is False


def test_local_model_download_fails_loudly_when_ollama_does_not_confirm() -> None:
    ai_service.pull_local_model(
        "http://ollama:11434", "m", lambda *a, **k: Reply({"status": "success"})
    )
    with pytest.raises(ai_service.AIServiceError):
        ai_service.pull_local_model("http://ollama:11434", "m", lambda *a, **k: Reply({}))


def test_a_service_that_refuses_json_mode_and_temperature_still_answers() -> None:
    payloads: list[dict[str, Any]] = []

    def post(url: str, **kwargs: Any) -> Reply:
        payloads.append(dict(kwargs["json"]))
        if "temperature" in kwargs["json"]:
            return Reply({}, 400, "temperature: any value below 1 is not supported")
        if "response_format" in kwargs["json"]:
            return Reply({}, 400, "response_format: json_object is not supported")
        return completion('Voici :\n```json\n{"category": "invoice"}\n```')

    config = ai_config.AIConfig(
        "anthropic", "openai", "https://api.anthropic.com/v1", "claude-x", "k"
    )
    result = llm.OpenAICompatibleChat(config, post).complete("s", "u", {"type": "object"})
    assert result.data == {"category": "invoice"}
    assert len(payloads) == 3 and set(payloads[2]) == {"model", "messages"}


def test_anthropic_and_gemini_are_offered_and_anthropic_lists_with_its_own_headers() -> None:
    known = ai_config.providers()
    assert known["gemini"].base_url.endswith("/v1beta/openai")
    seen: dict[str, Any] = {}

    def get(url: str, **kwargs: Any) -> Reply:
        seen.update(url=url, headers=kwargs["headers"])
        return Reply({"data": [{"id": "claude-b"}, {"id": "claude-a"}]})

    config = ai_config.AIConfig("anthropic", "openai", known["anthropic"].base_url, "", "k")
    assert ai_service.list_models(config, get) == [{"id": "claude-a"}, {"id": "claude-b"}]
    assert seen["url"] == "https://api.anthropic.com/v1/models"
    assert seen["headers"] == {"x-api-key": "k", "anthropic-version": "2023-06-01"}
