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
            '{"fields":[{"key":"iban","found":true,"raw_value":"FR76","confidence":0.93}]}'
        )
    )
    result, metrics = provider.extract("contenu", {"iban": {"description": "IBAN", "type": "iban"}})
    assert result.fields[0].key == "iban" and result.fields[0].confidence == 0.93
    assert metrics["tokens"] == 15 and metrics["repaired"] is False


def test_mistral_normalizes_value_and_nested_source_from_list_output():
    provider = MistralProvider(
        post=lambda *args, **kwargs: response(
            '{"fields":[{"key":"iban","value":"FR76","confidence":0.93,'
            '"source":{"excerpt":"IBAN : FR76"}}]}'
        )
    )
    result, _ = provider.extract("contenu", {"iban": {"description": "IBAN", "type": "iban"}})
    assert result.fields[0].found is True
    assert result.fields[0].raw_value == "FR76"
    assert result.fields[0].source_excerpt == "IBAN : FR76"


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
