from __future__ import annotations

import re
from collections.abc import Callable
from copy import deepcopy
from typing import Any

DOMAIN = re.compile(r"(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")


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
        "id": "gandi",
        "label": "Gandi",
        "description": "Boîte Gandi Mail liée à votre nom de domaine.",
        "imap_host": "mail.gandi.net",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "mail.gandi.net",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe de la boîte e-mail.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": [],
    },
    {
        "id": "zoho",
        "label": "Zoho Mail",
        "description": "Messagerie Zoho hébergée en Europe.",
        "imap_host": "imap.zoho.eu",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.zoho.eu",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez un mot de passe d’application Zoho.",
        "help_url": None,
        "requires_app_password": True,
        "oauth_ready": False,
        "domains": ["zohomail.eu"],
    },
    {
        "id": "orange",
        "label": "Orange",
        "description": "Adresse Orange ou Wanadoo.",
        "imap_host": "imap.orange.fr",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.orange.fr",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe de la boîte e-mail.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["orange.fr", "wanadoo.fr"],
    },
    {
        "id": "free",
        "label": "Free",
        "description": "Adresse Free.",
        "imap_host": "imap.free.fr",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.free.fr",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe de la boîte e-mail.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["free.fr"],
    },
    {
        "id": "laposte",
        "label": "La Poste",
        "description": "Adresse laposte.net.",
        "imap_host": "imap.laposte.net",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.laposte.net",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez le mot de passe de la boîte e-mail.",
        "help_url": None,
        "requires_app_password": False,
        "oauth_ready": False,
        "domains": ["laposte.net"],
    },
    {
        "id": "yahoo",
        "label": "Yahoo Mail",
        "description": "Compte Yahoo personnel.",
        "imap_host": "imap.mail.yahoo.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.mail.yahoo.com",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez un mot de passe d’application Yahoo.",
        "help_url": None,
        "requires_app_password": True,
        "oauth_ready": False,
        "domains": ["yahoo.com", "yahoo.fr"],
    },
    {
        "id": "icloud",
        "label": "iCloud Mail",
        "description": "Adresse iCloud, me.com ou mac.com.",
        "imap_host": "imap.mail.me.com",
        "imap_port": 993,
        "imap_tls": True,
        "smtp_host": "smtp.mail.me.com",
        "smtp_port": 587,
        "smtp_security": "starttls",
        "username_hint": "Votre adresse e-mail complète",
        "credential_hint": "Utilisez un mot de passe pour application Apple.",
        "help_url": None,
        "requires_app_password": True,
        "oauth_ready": False,
        "domains": ["icloud.com", "me.com", "mac.com"],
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


GOOGLE_STEPS = [
    "Activez la validation en deux étapes sur le compte Google de cette boîte.",
    "Créez un mot de passe d’application : Google affiche un code de 16 caractères.",
    "Collez ce code ci-dessous, à la place du mot de passe habituel.",
]
MICROSOFT_NOTICE = (
    "Microsoft refuse le plus souvent la connexion par mot de passe. Si le test échoue, "
    "la connexion Microsoft doit être préparée une fois par votre informatique, dans "
    "Paramètres > Connexion Google et Microsoft."
)
OWN_PASSWORD = ["Saisissez le mot de passe de la boîte, celui que vous utilisez sur le webmail."]

# What a person has to do, in order, to connect each service; shown as is in the assistant.
GUIDANCE: dict[str, dict[str, Any]] = {
    "gmail": {
        "oauth_provider": "gmail",
        "setup_steps": GOOGLE_STEPS,
        "setup_url": "https://myaccount.google.com/apppasswords",
        "mx_suffixes": [],
    },
    "google_workspace": {
        "oauth_provider": "gmail",
        "setup_steps": [
            *GOOGLE_STEPS,
            "Si Google refuse de créer le code, votre administrateur Google Workspace doit "
            "autoriser les mots de passe d’application.",
        ],
        "setup_url": "https://myaccount.google.com/apppasswords",
        "mx_suffixes": ["google.com", "googlemail.com"],
    },
    "outlook": {
        "oauth_provider": "microsoft",
        "password_supported": False,
        "notice": MICROSOFT_NOTICE,
        "mx_suffixes": [],
    },
    "microsoft365": {
        "oauth_provider": "microsoft",
        "password_supported": False,
        "notice": MICROSOFT_NOTICE,
        "mx_suffixes": ["outlook.com"],
    },
    "ovh": {"setup_steps": OWN_PASSWORD, "mx_suffixes": ["ovh.net"]},
    "infomaniak": {
        "setup_steps": OWN_PASSWORD,
        "mx_suffixes": ["infomaniak.ch", "infomaniak.com"],
    },
    "ionos": {
        "setup_steps": OWN_PASSWORD,
        "mx_suffixes": ["ionos.fr", "ionos.com", "kundenserver.de", "1and1.com"],
    },
    "gandi": {"setup_steps": OWN_PASSWORD, "mx_suffixes": ["gandi.net"]},
    "zoho": {
        "setup_steps": [
            "Dans votre compte Zoho, ouvrez Sécurité puis Mots de passe d’application.",
            "Créez un mot de passe pour MailPilot et collez-le ci-dessous.",
        ],
        "setup_url": "https://accounts.zoho.eu/home#security/app_password",
        "mx_suffixes": ["zoho.eu", "zoho.com"],
    },
    "orange": {"setup_steps": OWN_PASSWORD},
    "free": {"setup_steps": OWN_PASSWORD},
    "laposte": {"setup_steps": OWN_PASSWORD},
    "yahoo": {
        "setup_steps": [
            "Dans la sécurité de votre compte Yahoo, générez un mot de passe d’application.",
            "Collez-le ci-dessous, à la place du mot de passe habituel.",
        ],
        "setup_url": "https://login.yahoo.com/account/security",
    },
    "icloud": {
        "setup_steps": [
            "Sur le site de votre compte Apple, créez un mot de passe pour application.",
            "Collez-le ci-dessous, à la place du mot de passe habituel.",
        ],
        "setup_url": "https://account.apple.com/account/manage",
    },
    "custom": {
        "setup_steps": [
            "Demandez à votre hébergeur l’adresse des serveurs IMAP et SMTP de la boîte.",
            "Saisissez-les ci-dessous avec l’identifiant et le mot de passe de la boîte.",
        ],
    },
}


def _oauth_state(oauth_provider: str | None, ready: set[str] | None) -> tuple[bool, bool]:
    """(really usable, demonstration only) for the OAuth sign-in of a service.

    ``ready`` lists the sign-ins this organization has prepared; without it only the
    environment variables are looked at."""
    if not oauth_provider:
        return False, False
    from ..oauth.credentials import environment_credentials
    from ..oauth.service import simulation_allowed

    usable = (
        oauth_provider in ready
        if ready is not None
        else environment_credentials(oauth_provider).configured
    )
    return usable, simulation_allowed() and not usable


def _live(preset: dict[str, Any], ready: set[str] | None = None) -> dict[str, Any]:
    item = deepcopy(preset)
    guidance = GUIDANCE.get(item["id"], {})
    item["oauth_provider"] = guidance.get("oauth_provider")
    # Offering a sign-in that this installation cannot complete only leads to an error
    # at the last step, so readiness follows the configuration, not the service.
    item["oauth_ready"], item["oauth_demo"] = _oauth_state(item["oauth_provider"], ready)
    item["password_supported"] = guidance.get("password_supported", True)
    item["setup_steps"] = list(guidance.get("setup_steps", []))
    item["setup_url"] = guidance.get("setup_url")
    item["notice"] = guidance.get("notice")
    return item


def list_provider_presets(ready: set[str] | None = None) -> list[dict[str, Any]]:
    from ..database import settings

    # Mailpit only exists in the development stack: nobody connects it by hand elsewhere.
    hidden = {"mailpit"} if settings.environment == "production" else set()
    return [_live(item, ready) for item in PROVIDER_PRESETS if item["id"] not in hidden]


def provider_preset(provider_id: str) -> dict[str, Any] | None:
    return next((_live(item) for item in PROVIDER_PRESETS if item["id"] == provider_id), None)


def mx_hosts(domain: str) -> list[str]:
    """Mail servers announced by a domain; empty when it cannot be resolved quickly."""
    import dns.exception
    import dns.resolver

    resolver = dns.resolver.Resolver()
    resolver.lifetime = 3
    try:
        answers = resolver.resolve(domain, "MX")
    except (dns.exception.DNSException, ValueError):
        return []
    return [str(answer.exchange).rstrip(".").lower() for answer in answers]


def detect_provider(
    email_address: str,
    mx_lookup: Callable[[str], list[str]] | None = None,
    ready: set[str] | None = None,
) -> dict[str, Any]:
    """Find the service behind an address or a domain. A company address says nothing by
    its name, so ``mx_lookup`` lets the domain's own mail servers answer."""
    address = email_address.strip().lower()
    domain = address.rsplit("@", 1)[-1] if "@" in address else address
    preset = next(
        (item for item in PROVIDER_PRESETS if domain and domain in item.get("domains", [])),
        None,
    )
    if preset:
        return {
            "provider": _live(preset, ready),
            "confidence": 1.0,
            "reason": f"Le domaine {domain} correspond à {preset['label']}.",
        }
    servers = mx_lookup(domain) if mx_lookup and DOMAIN.fullmatch(domain) else []
    for item in PROVIDER_PRESETS:
        suffixes = GUIDANCE.get(item["id"], {}).get("mx_suffixes", [])
        if any(server == s or server.endswith("." + s) for server in servers for s in suffixes):
            return {
                "provider": _live(item, ready),
                "confidence": 0.9,
                "reason": f"Les e-mails de {domain} sont hébergés par {item['label']}.",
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
