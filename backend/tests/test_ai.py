import httpx
import pytest
from pydantic import ValidationError

from app.ai import DeterministicProvider, MistralProvider


def response(content: str) -> httpx.Response:
    request = httpx.Request("POST", "https://api.mistral.ai")
    return httpx.Response(
        200,
        request=request,
        json={
            "choices": [{"message": {"content": content}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        },
    )


def test_mistral_accepts_only_pydantic_validated_json():
    provider = MistralProvider(
        post=lambda *args, **kwargs: response(
            '{"fields":[{"key":"iban","found":true,"raw_value":"FR1420041010050500013M02606","confidence":0.93}]}'
        )
    )
    result, metrics = provider.extract(
        "IBAN : FR1420041010050500013M02606", {"iban": {"description": "IBAN", "type": "iban"}}
    )
    assert result.fields[0].key == "iban" and result.fields[0].confidence == 0.93
    assert metrics["tokens"] == 15 and metrics["repaired"] is False


def test_mistral_normalizes_value_and_nested_source_from_list_output():
    provider = MistralProvider(
        post=lambda *args, **kwargs: response(
            '{"fields":[{"key":"iban","value":"FR1420041010050500013M02606","confidence":0.93,'
            '"source":{"excerpt":"IBAN : FR1420041010050500013M02606"}}]}'
        )
    )
    result, _ = provider.extract(
        "IBAN : FR1420041010050500013M02606", {"iban": {"description": "IBAN", "type": "iban"}}
    )
    assert result.fields[0].found is True
    assert result.fields[0].raw_value == "FR1420041010050500013M02606"
    assert result.fields[0].source_excerpt == "IBAN : FR1420041010050500013M02606"


def test_mistral_repairs_invalid_output_only_once():
    replies = iter(
        [response("not json"), response('{"fields":[{"key":"iban","found":false,"confidence":0}]}')]
    )
    provider = MistralProvider(post=lambda *args, **kwargs: next(replies))
    result, metrics = provider.extract("contenu", {"iban": {"description": "IBAN", "type": "iban"}})
    assert not result.fields[0].found and metrics["repaired"] is True
    failing = MistralProvider(post=lambda *args, **kwargs: response("still invalid"))
    with pytest.raises((ValueError, ValidationError)):
        failing.extract("contenu", {"iban": {"description": "IBAN", "type": "iban"}})


def test_deterministic_provider_extracts_demo_fields_without_network() -> None:
    result, metrics = DeterministicProvider().extract(
        "\n".join(
            [
                "Raison sociale : Nova Conseil SARL",
                "SIREN : 349 992 834",
                "Adresse : 4 rue des Ateliers, 44000 Nantes, France",
                "Contact : lea.martin@nova-conseil.example",
                "Titulaire du compte : Nova Conseil SARL",
                "IBAN : FR76 3000 6000 0112 3456 7890 189",
            ]
        ),
        {
            "company_name": {"type": "text", "description": "Identité"},
            "registration_number": {
                "type": "registration_number",
                "description": "SIREN",
            },
            "address": {"type": "address", "description": "Adresse"},
            "contact_email": {"type": "email", "description": "Contact"},
            "iban": {"type": "iban", "description": "IBAN"},
            "account_holder": {"type": "text", "description": "Titulaire"},
        },
    )
    values = {item.key: item.raw_value for item in result.fields if item.found}
    assert values["company_name"] == "Nova Conseil SARL"
    assert values["registration_number"] == "349 992 834"
    assert values["iban"] == "FR76 3000 6000 0112 3456 7890 189"
    assert values["account_holder"] == "Nova Conseil SARL"
    assert metrics["provider"] == "deterministic"
    assert metrics["estimated_cost"] == 0


def ollama_response(content: str) -> httpx.Response:
    request = httpx.Request("POST", "http://ollama:11434/api/chat")
    return httpx.Response(
        200,
        request=request,
        json={"message": {"content": content}, "prompt_eval_count": 40, "eval_count": 12},
    )


def test_ollama_sends_a_constraining_schema_and_reports_local_usage() -> None:
    from app.ai import OllamaProvider

    calls: list[tuple[str, dict]] = []

    def post(url: str, **kwargs) -> httpx.Response:
        calls.append((url, kwargs["json"]))
        return ollama_response(
            '{"fields":{"iban":{"source_excerpt":"IBAN : FR1420041010050500013M02606",'
            '"raw_value":"FR1420041010050500013M02606","found":true,"confidence":0.8}}}'
        )

    provider = OllamaProvider(post=post, base_url="http://local:11434/", model="test-model")
    result, metrics = provider.extract(
        "IBAN : FR14 2004 1010 0505 0001 3M02 606",
        {"iban": {"description": "IBAN", "type": "iban"}},
    )

    url, payload = calls[0]
    assert url == "http://local:11434/api/chat"
    assert payload["model"] == "test-model" and payload["stream"] is False
    assert payload["options"]["temperature"] == 0
    fields = payload["format"]["properties"]["fields"]
    assert fields["required"] == ["iban"]
    # Evidence is requested before the value and the decision.
    assert list(fields["properties"]["iban"]["properties"])[:2] == ["source_excerpt", "raw_value"]
    assert "Authorization" not in str(calls)
    assert result.fields[0].raw_value == "FR1420041010050500013M02606"
    assert metrics["ungrounded_fields"] == []
    assert metrics["provider"] == "ollama" and metrics["model"] == "test-model"
    assert metrics["tokens"] == 52 and metrics["estimated_cost"] == 0


def test_repair_accumulates_tokens_of_both_calls() -> None:
    replies = iter(
        [response("not json"), response('{"fields":[{"key":"iban","found":false,"confidence":0}]}')]
    )
    provider = MistralProvider(post=lambda *args, **kwargs: next(replies))
    _, metrics = provider.extract("contenu", {"iban": {"description": "IBAN", "type": "iban"}})
    assert metrics["repaired"] is True and metrics["tokens"] == 30


def test_provider_selection_follows_configuration(monkeypatch) -> None:
    from app import ai

    monkeypatch.setattr(ai.settings, "mistral_api_key", "")
    monkeypatch.setattr(ai.settings, "extraction_provider", "auto")
    assert ai.real_provider() is None
    assert isinstance(ai.extraction_provider(), ai.DisabledProvider)
    monkeypatch.setattr(ai.settings, "extraction_provider", "ollama")
    assert isinstance(ai.extraction_provider(), ai.OllamaProvider)
    monkeypatch.setattr(ai.settings, "extraction_provider", "deterministic")
    assert isinstance(ai.extraction_provider(), ai.DeterministicProvider)
    monkeypatch.setattr(ai.settings, "extraction_provider", "mistral")
    monkeypatch.setattr(ai.settings, "mistral_api_key", "key")
    hosted = ai.extraction_provider()
    assert isinstance(hosted, ai.OpenAICompatibleProvider)
    assert (hosted.config.provider, hosted.config.api_key) == ("mistral", "key")


def _grounded(text: str, field_type: str, value: str, confidence: float = 1.0):
    from app.ai import ground_extraction
    from app.schemas import LLMExtraction, LLMField

    extraction = LLMExtraction(
        fields=[LLMField(key="field", found=True, raw_value=value, confidence=confidence)]
    )
    flagged = ground_extraction(text, {"field": {"type": field_type}}, extraction)
    return extraction.fields[0], flagged


def test_grounding_keeps_values_that_differ_only_by_formatting() -> None:
    field, flagged = _grounded(
        "IBAN : FR14 2004 1010 0505 0001 3M02 606", "iban", "FR1420041010050500013M02606"
    )
    assert flagged == [] and field.confidence == 1
    field, flagged = _grounded("Société : Boréal Ingénierie", "text", "BOREAL INGENIERIE")
    assert flagged == [] and field.found


def test_grounding_fixes_an_email_one_typo_away_and_sends_it_to_review() -> None:
    field, flagged = _grounded(
        "Écrire à claire.petit@granit.example, pas à no-reply@portail.example.",
        "email",
        "clare.petit@granit.example",
    )
    assert flagged == ["field"]
    assert field.raw_value == "claire.petit@granit.example"
    assert field.confidence == 0.85  # below the automatic threshold


def test_grounding_distrusts_a_value_absent_from_the_source() -> None:
    field, flagged = _grounded("Société : Atlas Logistique", "text", "Orion Maintenance")
    assert flagged == ["field"] and field.found and field.confidence == 0.3


@pytest.mark.parametrize(
    ("field_type", "value"),
    [
        ("text", "contact@nova-conseil.example"),
        ("registration_number", "CH18 0076 2016 2385 2957 A"),
        ("iban", "compte principal"),
        ("email", "Julie Morel"),
        ("date", "hier"),
    ],
)
def test_grounding_discards_values_that_cannot_fit_the_field_type(
    field_type: str, value: str
) -> None:
    field, flagged = _grounded(f"Texte contenant {value}.", field_type, value)
    assert flagged == ["field"]
    assert not field.found and field.raw_value is None and field.confidence == 0


def test_grounding_leaves_reformatted_dates_and_amounts_alone() -> None:
    field, flagged = _grounded("Survenu le 14/03/2026", "date", "2026-03-14")
    assert flagged == [] and field.confidence == 1


def test_without_an_engine_extraction_refuses_instead_of_finding_nothing(monkeypatch) -> None:
    import pytest

    from app import ai, pipeline

    monkeypatch.setattr(ai.settings, "mistral_api_key", "")
    monkeypatch.setattr(ai.settings, "extraction_provider", "auto")
    # "Nothing found" would make the case ask the correspondent for every document again.
    with pytest.raises(ai.AIEngineMissing, match="Paramètres > Moteur d’IA"):
        pipeline._mistral("Raison sociale : ACME", [])
