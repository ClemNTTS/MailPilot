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
