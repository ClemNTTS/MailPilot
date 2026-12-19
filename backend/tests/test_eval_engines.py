import argparse

import pytest

from app import ai_config, llm
from app.ai import DeterministicProvider, OllamaProvider, OpenAICompatibleProvider, real_provider
from app.evals import engines


def parse(*argv: str) -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    engines.add_arguments(parser)
    return parser.parse_args(list(argv))


def test_every_provider_of_the_application_can_be_evaluated() -> None:
    for name, known in ai_config.providers().items():
        argv = ["--provider", name, "--model", "m"]
        if not known.base_url:
            argv += ["--base-url", "http://engine.example/v1"]
        environ = {engines.KEY_VARIABLES[name]: "secret"} if name in engines.KEY_VARIABLES else {}
        config = engines.resolve(parse(*argv), environ)
        assert config.usable and config.provider == name and config.model == "m"
        expected = OllamaProvider if name == "ollama" else OpenAICompatibleProvider
        assert isinstance(real_provider(config), expected)


def test_the_key_comes_from_the_environment_and_is_never_shown() -> None:
    config = engines.resolve(
        parse("--provider", "gemini", "--model", "gemini-x"), {"GEMINI_API_KEY": "secret"}
    )
    assert config.api_key == "secret" and "secret" not in repr(config)
    assert config.base_url.endswith("/v1beta/openai")
    other = engines.resolve(
        parse("--provider", "openai", "--model", "m", "--api-key-env", "TEAM_KEY"),
        {"TEAM_KEY": "k2"},
    )
    assert other.api_key == "k2"
    with pytest.raises(engines.EngineError, match="ANTHROPIC_API_KEY"):
        engines.resolve(parse("--provider", "anthropic", "--model", "m"), {})


def test_missing_pieces_are_named_and_the_default_calls_no_model() -> None:
    with pytest.raises(engines.EngineError, match="--model"):
        engines.resolve(parse("--provider", "openrouter"), {})
    assert engines.resolve(parse("--provider", "ollama"), {}).model  # shipped default
    with pytest.raises(engines.EngineError, match="--base-url"):
        engines.resolve(parse("--provider", "custom", "--model", "m"), {})
    local = engines.resolve(parse("--provider", "ollama", "--model", "qwen2.5:7b"), {})
    assert local.base_url == "http://localhost:11434"
    assert (
        engines.resolve(
            parse("--ollama-url", "http://x:1", "--provider", "ollama", "--model", "m"), {}
        ).base_url
        == "http://x:1"
    )
    nothing = engines.resolve(parse(), {})
    assert real_provider(nothing) is None and isinstance(DeterministicProvider(), object)


def test_a_run_is_paced_and_a_busy_service_is_asked_again() -> None:
    now, waits = [0.0], []

    def sleep(seconds: float) -> None:
        waits.append(seconds)
        now[0] += seconds

    call = engines.throttled(lambda: now[0], 10, clock=lambda: now[0], sleep=sleep)
    assert [call(), call(), call()] == [0.0, 6.0, 12.0] and waits == [6.0, 6.0]

    class Response:
        def __init__(self, status: int) -> None:
            self.status_code, self.headers, self.text = status, {"retry-after": "3"}, ""

        def raise_for_status(self) -> None:
            assert self.status_code == 200

        def json(self) -> dict:
            return {"choices": [{"message": {"content": "{}"}}]}

    answers, paused = [Response(429), Response(503), Response(200)], []
    config = ai_config.AIConfig("gemini", "openai", "http://engine.example", "m", "k")
    body = llm.chat_completion(lambda *a, **k: answers.pop(0), config, [], sleep=paused.append)
    assert body["choices"] and paused == [3.0, 3.0]


def test_a_pause_is_not_counted_as_model_latency(monkeypatch) -> None:
    from app.evals import clock

    monkeypatch.setattr(clock.time, "sleep", lambda seconds: None)
    started = clock.now()
    clock.pause(30)
    assert clock.now() - started < -29  # the stopwatch stood still while "sleeping"
