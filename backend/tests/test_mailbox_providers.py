from app.mailboxes.providers import (
    detect_provider,
    diagnostic_suggestion,
    list_provider_presets,
)


def test_provider_catalogue_contains_every_supported_service() -> None:
    ids = {item["id"] for item in list_provider_presets()}
    assert {
        "gmail",
        "google_workspace",
        "outlook",
        "microsoft365",
        "ovh",
        "infomaniak",
        "ionos",
        "mailpit",
        "custom",
    } <= ids


def test_known_consumer_domains_are_detected() -> None:
    gmail = detect_provider("dossiers@gmail.com")
    outlook = detect_provider("operations@outlook.com")

    assert gmail["provider"]["id"] == "gmail"
    assert gmail["confidence"] == 1
    assert outlook["provider"]["id"] == "outlook"


def test_unknown_domain_keeps_manual_choice() -> None:
    result = detect_provider("factures@entreprise.example")
    assert result["provider"]["id"] == "custom"
    assert result["confidence"] == 0
    assert "Choisissez" in result["reason"]


def test_provider_diagnostics_offer_actionable_help() -> None:
    gmail = diagnostic_suggestion("gmail", "IMAP")
    mailpit = diagnostic_suggestion("mailpit", "IMAP")

    assert "mot de passe d’application" in gmail
    assert "ne fournit pas de boîte IMAP" in mailpit


def test_a_company_domain_is_recognised_from_its_mail_servers() -> None:
    servers = {
        "cabinet-durand.fr": ["aspmx.l.google.com", "alt1.aspmx.l.google.com"],
        "assurances-martin.fr": ["assurances-martin-fr.mail.protection.outlook.com"],
        "garage-leroy.fr": ["mx1.mail.ovh.net"],
        "filtre.fr": ["mx.passerelle-antispam.example"],
    }
    found = {
        domain: detect_provider(f"contact@{domain}", mx_lookup=lambda d: servers.get(d, []))
        for domain in servers
    }
    assert found["cabinet-durand.fr"]["provider"]["id"] == "google_workspace"
    assert found["assurances-martin.fr"]["provider"]["id"] == "microsoft365"
    assert found["garage-leroy.fr"]["provider"]["id"] == "ovh"
    assert "hébergés par OVHcloud" in found["garage-leroy.fr"]["reason"]
    # A filtering gateway hides the real host: the person chooses, nothing is guessed.
    assert found["filtre.fr"]["provider"]["id"] == "custom"


def test_only_a_plain_domain_is_ever_looked_up() -> None:
    asked: list[str] = []
    for value in ["x@localhost", "x@10.0.0.1", "x@bad domain.fr", "x@-bad.fr", ""]:
        detect_provider(value, mx_lookup=lambda d: asked.append(d) or [])
    assert asked == []


def test_oauth_is_offered_only_when_this_installation_can_complete_it(monkeypatch) -> None:
    from app.mailboxes.providers import provider_preset
    from app.oauth import credentials as oauth

    monkeypatch.setattr(oauth.settings, "google_oauth_client_id", "")
    monkeypatch.setattr(oauth.settings, "google_oauth_client_secret", "")
    monkeypatch.setattr(oauth.settings, "environment", "production")
    gmail = provider_preset("gmail")
    assert (gmail["oauth_ready"], gmail["oauth_demo"]) == (False, False)
    # The password route is then fully guided, with a direct link.
    assert len(gmail["setup_steps"]) == 3 and "apppasswords" in gmail["setup_url"]

    monkeypatch.setattr(oauth.settings, "environment", "development")
    assert provider_preset("gmail")["oauth_demo"] is True

    monkeypatch.setattr(oauth.settings, "google_oauth_client_id", "id")
    monkeypatch.setattr(oauth.settings, "google_oauth_client_secret", "secret")
    gmail = provider_preset("gmail")
    assert (gmail["oauth_ready"], gmail["oauth_demo"]) == (True, False)
    assert provider_preset("ovh")["oauth_ready"] is False


def test_microsoft_mailboxes_warn_that_a_password_rarely_works() -> None:
    from app.mailboxes.providers import provider_preset

    preset = provider_preset("microsoft365")
    assert preset["password_supported"] is False
    assert "Microsoft refuse le plus souvent" in preset["notice"]


def test_the_local_test_server_is_not_offered_in_production(monkeypatch) -> None:
    from app.database import settings

    monkeypatch.setattr(settings, "environment", "production")
    assert "mailpit" not in {item["id"] for item in list_provider_presets()}
