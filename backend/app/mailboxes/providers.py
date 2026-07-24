from __future__ import annotations

from copy import deepcopy
from typing import Any


PROVIDER_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "id": "gmail",
        "label": "Gmail",
        "description": "Compte Gmail personnel avec mot de passe d’application.",
        "imap_host": "imap.gmail.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.gmail.com",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse Gmail complète",
        "credential_hint": "Utilisez un mot de passe d’application Google à 16 caractères.",
        "help_url": "https://support.google.com/accounts/answer/185833",
        "requires_app_password": True,
        "oauth_ready": True,
        "domains": ["gmail.com", "googlemail.com"],
    },
    {
        "id": "google_workspace",
        "label": "Google Workspace",
        "description": "Messagerie professionnelle hébergée par Google.",
        "imap_host": "imap.gmail.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.gmail.com",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse professionnelle complète",
        "credential_hint": (
            "Activez IMAP et créez un mot de passe d’application si votre administrateur "
            "Workspace l’autorise."
        ),
        "help_url": "https://support.google.com/a/answer/105694",
        "requires_app_password": True,
        "oauth_ready": True,
        "domains": [],
    },
    {
        "id": "outlook",
        "label": "Outlook.com",
        "description": "Compte Outlook, Hotmail ou Live personnel.",
        "imap_host": "outlook.office365.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp-mail.outlook.com",
        "smtp_port": 587,
        "smtp_security": "starttls",
        "username_hint": "Votre adresse Outlook complète",
        "credential_hint": (
            "Microsoft peut exiger un mot de passe d’application lorsque la double "
            "authentification est active."
        ),
        "help_url": "https://support.microsoft.com/office/pop-imap-and-smtp-settings",
        "requires_app_password": True,
        "oauth_ready": True,
        "domains": ["outlook.com", "hotmail.com", "live.com", "msn.com"],
    },
    {
        "id": "microsoft365",
        "label": "Microsoft 365",
        "description": "Boîte professionnelle Microsoft 365 ou Exchange Online.",
        "imap_host": "outlook.office365.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.office365.com",
        "smtp_port": 587,
        "smtp_security": "starttls",
        "username_hint": "Votre adresse professionnelle complète",
        "credential_hint": (
            "IMAP et SMTP authentifié doivent être autorisés par votre administrateur. "
            "OAuth sera proposé lorsque l’application Microsoft sera configurée."
        ),
        "help_url": "https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/",
        "requires_app_password": True,
        "oauth_ready": True,
        "domains": ["office365.com", "onmicrosoft.com"],
    },
    {
        "id": "ovh",
        "label": "OVHcloud",
        "description": "MX Plan, Email Pro ou Hosted Exchange OVHcloud.",
        "imap_host": "ssl0.ovh.net",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "ssl0.ovh.net",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe défini dans votre espace client OVHcloud.",
        "help_url": "https://help.ovhcloud.com/csm/fr-email-mx-plan-manual-configuration",
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["ovh.fr", "ovh.com"],
    },
    {
        "id": "infomaniak",
        "label": "Infomaniak",
        "description": "Adresse Mail Service ou kSuite Infomaniak.",
        "imap_host": "mail.infomaniak.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "mail.infomaniak.com",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": (
            "Utilisez le mot de passe de l’adresse e-mail, distinct du compte Manager."
        ),
        "help_url": "https://www.infomaniak.com/fr/support/faq/787",
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["ik.me", "etik.com", "ikmail.com"],
    },
    {
        "id": "ionos",
        "label": "IONOS",
        "description": "Messagerie IONOS personnelle ou professionnelle.",
        "imap_host": "imap.ionos.fr",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.ionos.fr",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe associé à la boîte dans votre espace IONOS.",
        "help_url": "https://www.ionos.fr/assistance/email/",
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["ionos.fr", "ionos.com", "1and1.fr", "1and1.com"],
    },
    {
        "id": "mailpit",
        "label": "Mailpit local",
        "description": "Inspection locale des envois dans Docker, sans authentification.",
        "imap_host": "imap.invalid",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "mailpit",
        "smtp_port": 1025,
        "smtp_security": "plain",
        "username_hint": "Aucun identifiant requis",
        "credential_hint": "Aucun mot de passe requis. IMAP reste indisponible en local.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": [],
    },
    {
        "id": "custom",
        "label": "Serveur personnalisé",
        "description": "Configuration IMAP/SMTP fournie par votre hébergeur.",
        "imap_host": "",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "",
        "smtp_port": 465,
        "smtp_security": "auto",
        "username_hint": "Identifiant communiqué par votre hébergeur",
        "credential_hint": "Consultez la documentation de votre service de messagerie.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": [],
    },
)


def list_provider_presets() -> list[dict[str, Any]]:
    return deepcopy(list(PROVIDER_PRESETS))


def provider_preset(provider_id: str) -> dict[str, Any] | None:
    return next(
        (deepcopy(item) for item in PROVIDER_PRESETS if item["id"] == provider_id),
        None,
    )


def detect_provider(email_address: str) -> dict[str, Any]:
    address = email_address.strip().lower()
    domain = address.rsplit("@", 1)[-1] if "@" in address else address
    preset = next(
        (item for item in PROVIDER_PRESETS if domain and domain in item.get("domains", [])),
        None,
    )
    if preset:
        return {
            "provider": deepcopy(preset),
            "confidence": 1.0,
            "reason": f"Le domaine {domain} correspond à {preset['label']}.",
        }
    return {
        "provider": provider_preset("custom"),
        "confidence": 0.0,
        "reason": (
            "Le fournisseur ne peut pas être déduit du domaine. "
            "Choisissez votre service ou utilisez la configuration personnalisée."
        ),
    }


def diagnostic_suggestion(provider_id: str, service: str) -> str:
    preset = provider_preset(provider_id) or provider_preset("custom")
    if provider_id == "mailpit" and service == "IMAP":
        return "Mailpit inspecte les envois SMTP mais ne fournit pas de boîte IMAP."
    if preset and preset["requires_app_password"]:
        return (
            f"Vérifiez que l’accès {service} est autorisé puis utilisez un mot de passe "
            "d’application plutôt que le mot de passe habituel."
        )
    return (
        f"Vérifiez l’hôte et le port {service}, puis confirmez l’identifiant auprès "
        "de votre fournisseur."
    )
