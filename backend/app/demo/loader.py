"""Load the six supplier scenarios through the authenticated API.

The loader is a client of the API on purpose: the demonstration goes through the same
import, pipeline and audit paths as real mail. It ships inside the image
(``python -m app.demo``) and backs ``scripts/run_demo.py`` for development and CI.

``--verify`` additionally asserts the business outcome of each scenario. Those
assertions describe the deterministic engine; a model may legitimately differ.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
import time
from email import policy
from email.parser import BytesParser
from pathlib import Path

import httpx


DATA = Path(__file__).resolve().parent / "data"


NO_ENGINE = """Aucun moteur d’IA n’est configuré : la démonstration n’a pas été chargée.
Sans moteur, MailPilot ne peut rien lire dans les pièces jointes. Deux possibilités :

  1. Choisir un moteur dans l’application : Paramètres > Moteur d’IA
     (service hébergé avec une clé, ou modèle local), puis relancer cette commande.

  2. Voir la démonstration sans IA, avec des règles fixes prévues pour ces six e-mails :
     ajouter la ligne  EXTRACTION_PROVIDER=deterministic  dans un fichier .env placé à
     côté de docker-compose.yml, relancer  docker compose --profile demo up -d
     puis cette commande. À réserver à la démonstration : ces règles ne lisent pas
     de vrais courriers."""


def parse_args(
    argv: list[str] | None = None, defaults: dict[str, object] | None = None
) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Injecte les scénarios de démonstration MailPilot")
    parser.add_argument("--api", default="http://localhost:8000/api/v1")
    parser.add_argument("--email", default="admin@demo.mailpilot.fr")
    parser.add_argument("--password", default="ChangeMe123!")
    parser.add_argument("--mailbox-id")
    parser.add_argument("--case-type-id")
    parser.add_argument(
        "--local-mailpit",
        action="store_true",
        help="Crée ou réutilise une boîte d’import locale dont les envois vont vers Mailpit.",
    )
    parser.add_argument(
        "--run-id",
        help="Suffixe les Message-ID pour rejouer les scénarios dans de nouveaux dossiers",
    )
    parser.add_argument(
        "--wait", type=int, default=45, help="Attente maximale des pipelines en secondes"
    )
    parser.add_argument(
        "--verify",
        action=argparse.BooleanOptionalAction,
        default=False,
        help="Contrôle le résultat métier attendu avec le moteur déterministe.",
    )
    parser.set_defaults(**(defaults or {}))
    return parser.parse_args(argv)


def require_ok(response: httpx.Response, action: str) -> dict:
    try:
        payload = response.json()
    except ValueError:
        payload = {"message": response.text[:500]}
    if response.is_error:
        message = payload.get("message", "erreur inconnue")
        correlation = payload.get("correlation_id", "absent")
        raise RuntimeError(
            f"{action} a échoué ({response.status_code}) : {message} [corrélation {correlation}]"
        )
    return payload


def variant_bytes(path: Path, run_id: str | None) -> bytes:
    raw = path.read_bytes()
    if not run_id:
        return raw
    suffix = re.sub(r"[^a-zA-Z0-9_-]", "-", run_id).strip("-")[:40]
    if not suffix:
        raise RuntimeError("--run-id doit contenir au moins un caractère alphanumérique")
    message = BytesParser(policy=policy.default).parsebytes(raw)

    def suffixed(value: str) -> str:
        clean = value.strip().strip("<>")
        local, separator, domain = clean.partition("@")
        return f"<{local}+{suffix}{separator}{domain}>"

    original_id = message.get("Message-ID")
    if original_id:
        message.replace_header("Message-ID", suffixed(original_id))
    subject = message.get("Subject")
    if subject:
        message.replace_header("Subject", f"{subject} [{suffix}]")
    for header in ("In-Reply-To", "References"):
        value = message.get(header)
        if value:
            message.replace_header(header, suffixed(value))
    return message.as_bytes()


def wait_for_execution(
    client: httpx.Client,
    case_id: str,
    execution_id: str,
    timeout: int,
) -> str:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        detail = require_ok(client.get(f"/cases/{case_id}"), "Lecture du pipeline")
        execution = next(
            (item for item in detail.get("pipeline", []) if item["id"] == execution_id),
            None,
        )
        if execution and execution["status"] in {"completed", "failed"}:
            return execution["status"]
        time.sleep(0.5)
    return "timeout"


def ensure_procedure(
    client: httpx.Client,
    headers: dict[str, str],
    timeout: int,
) -> str:
    listing = require_ok(client.get("/procedures?page_size=100"), "Lecture des procédures")
    existing = next(
        (
            item
            for item in listing["items"]
            if item["name"] == "Contrôle onboarding fournisseur" and item["status"] != "deleted"
        ),
        None,
    )
    if existing:
        procedure_id = existing["id"]
        if existing["status"] == "failed":
            # A previous run may have failed for an environment reason: retry the indexing.
            require_ok(
                client.post(f"/procedures/{procedure_id}/reindex", headers=headers),
                "Réindexation de la procédure",
            )
            time.sleep(1)
    else:
        path = DATA / "procedure-controle-fournisseur.txt"
        with path.open("rb") as handle:
            created = require_ok(
                client.post(
                    "/procedures",
                    headers=headers,
                    data={"name": "Contrôle onboarding fournisseur"},
                    files={"file": (path.name, handle, "text/plain")},
                ),
                "Import de la procédure",
            )
        procedure_id = created["id"]
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        detail = require_ok(
            client.get(f"/procedures/{procedure_id}"),
            "Vérification de la procédure",
        )
        status = detail["document"]["status"]
        if status == "indexed":
            if not detail["chunks"]:
                raise RuntimeError("La procédure est indexée sans aucun extrait")
            return procedure_id
        if status == "failed":
            raise RuntimeError("L’indexation de la procédure a échoué")
        time.sleep(0.5)
    raise RuntimeError("L’indexation de la procédure dépasse le délai d’attente")


def ensure_templates(
    client: httpx.Client,
    headers: dict[str, str],
) -> dict[str, str]:
    listing = require_ok(client.get("/templates?page_size=100"), "Lecture des templates")
    published = {
        item["file_type"]: item["id"]
        for item in listing["items"]
        if item["name"].startswith("Fiche fournisseur démo") and item["status"] == "published"
    }
    mime_types = {
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }
    for file_type, mime_type in mime_types.items():
        if file_type in published:
            continue
        path = DATA / "templates" / f"fiche-fournisseur.{file_type}"
        name = f"Fiche fournisseur démo {file_type.upper()}"
        with path.open("rb") as handle:
            template = require_ok(
                client.post(
                    "/templates",
                    headers=headers,
                    data={"name": name},
                    files={"file": (path.name, handle, mime_type)},
                ),
                f"Import du template {file_type.upper()}",
            )
        published_template = require_ok(
            client.post(f"/templates/{template['id']}/publish", headers=headers),
            f"Publication du template {file_type.upper()}",
        )
        published[file_type] = published_template["id"]
    return published


# The two other roles of the demonstration, so each screen can be seen as its real user.
# They take the password of the account that loads the demonstration: no known password
# is shipped.
DEMO_ACCOUNTS = (
    ("relecteur", "Camille Relecteur", "reviewer"),
    ("operateur", "Sacha Opérateur", "operator"),
)


def ensure_accounts(
    client: httpx.Client, headers: dict[str, str], admin: str, password: str
) -> list[str]:
    """Create the demonstration accounts that are missing; return every address."""
    domain = admin.rpartition("@")[2]
    addresses = []
    for name, full_name, role in DEMO_ACCOUNTS:
        email = f"{name}@{domain}"
        response = client.post(
            "/users",
            headers=headers,
            json={"email": email, "full_name": full_name, "role": role, "password": password},
        )
        if response.status_code != 409:
            require_ok(response, f"Création du compte {role}")
        addresses.append(email)
    return addresses


def main(argv: list[str] | None = None, defaults: dict[str, object] | None = None) -> int:
    return load(parse_args(argv, defaults))


def load(
    args: argparse.Namespace,
    session: dict[str, str] | None = None,
    with_accounts: bool = True,
) -> int:
    """Import the scenarios. ``session`` carries cookies of an account already signed in:
    the application's own button has no password to sign in with."""
    manifest_path = DATA / "manifest.json"
    if not manifest_path.exists():
        print(
            "Fixtures absentes. Exécutez d’abord : uv run python scripts/build_demo_fixtures.py",
            file=sys.stderr,
        )
        return 2
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    with httpx.Client(base_url=args.api, timeout=60, follow_redirects=True) as client:
        if session:
            login = {"email": args.email}
            cookies = dict(session)
        else:
            login = require_ok(
                client.post("/auth/login", json={"email": args.email, "password": args.password}),
                "Connexion",
            )
            # In production the session cookies are HTTPS-only and the cookie jar would not
            # send them back over the container's plain HTTP loopback.
            cookies = {cookie.name: cookie.value or "" for cookie in client.cookies.jar}
            client.cookies.clear()
        client.headers["Cookie"] = "; ".join(f"{name}={value}" for name, value in cookies.items())
        csrf = cookies.get("csrf_token")
        if not csrf:
            raise RuntimeError("Le serveur n’a pas délivré de jeton CSRF")
        headers = {"x-csrf-token": csrf}

        engine = require_ok(client.get("/settings/ai"), "Lecture du moteur d’IA")["current"]
        if not engine.get("ready"):
            print(NO_ENGINE, file=sys.stderr)
            return 3
        print(f"Moteur d’IA : {engine['label']}")

        mailboxes = require_ok(client.get("/mailboxes?page_size=100"), "Lecture des boîtes")
        candidates = [
            item
            for item in mailboxes["items"]
            if item.get("case_type_id") and (not args.mailbox_id or item["id"] == args.mailbox_id)
        ]
        if not candidates and not args.local_mailpit:
            raise RuntimeError(
                "Aucune boîte associée à un type de dossier. Configurez-la dans "
                "l’assistant MailPilot ou passez --mailbox-id."
            )
        mailbox = candidates[0] if candidates else None
        case_types = require_ok(
            client.get("/case-types?page_size=100"),
            "Lecture des types de dossier",
        )
        selected_type = next(
            (
                item
                for item in case_types["items"]
                if (
                    (args.case_type_id and item["id"] == args.case_type_id)
                    or (
                        not args.case_type_id
                        and item["name"] == "Onboarding fournisseur"
                        and item["status"] == "published"
                    )
                )
            ),
            None,
        )
        if not selected_type:
            raise RuntimeError(
                "Le type publié « Onboarding fournisseur » est introuvable. "
                "Créez-le dans MailPilot ou passez --case-type-id."
            )
        if args.local_mailpit:
            mailbox = next(
                (item for item in mailboxes["items"] if item["name"] == "Démonstration Mailpit"),
                None,
            )
            payload = {
                "name": "Démonstration Mailpit",
                "email_address": "fournisseurs@demo.mailpilot.fr",
                "host": "imap.invalid",
                "port": 993,
                "smtp_host": "mailpit",
                "smtp_port": 1025,
                "smtp_security": "plain",
                "username": "demo",
                "use_tls": True,
                "sync_enabled": False,
                "auto_reply_enabled": True,
                "case_type_id": selected_type["id"],
            }
            if mailbox:
                mailbox = require_ok(
                    client.patch(
                        f"/mailboxes/{mailbox['id']}",
                        headers=headers,
                        json=payload,
                    ),
                    "Configuration de la boîte Mailpit",
                )
            else:
                mailbox = require_ok(
                    client.post(
                        "/mailboxes",
                        headers=headers,
                        json={**payload, "password": "demo-local-only"},
                    ),
                    "Création de la boîte Mailpit",
                )
        if not mailbox:
            raise RuntimeError("Aucune boîte utilisable pour la démonstration")
        fields = require_ok(
            client.get(f"/case-types/{selected_type['id']}/fields"),
            "Lecture des champs du type",
        )
        required_keys = {"company_name", "registration_number", "iban", "address", "contact_email"}
        configured_keys = {item["key"] for item in fields["items"]}
        missing_keys = sorted(required_keys - configured_keys)
        if missing_keys:
            raise RuntimeError(
                "Le type de démonstration ne contient pas les champs requis : "
                + ", ".join(missing_keys)
            )
        if mailbox["case_type_id"] != selected_type["id"]:
            mailbox = require_ok(
                client.patch(
                    f"/mailboxes/{mailbox['id']}",
                    headers=headers,
                    json={"case_type_id": selected_type["id"]},
                ),
                "Association du type de dossier à la boîte",
            )
        procedure_id = ensure_procedure(client, headers, args.wait)
        templates = ensure_templates(client, headers)
        print(f"Connecté comme {login['email']} — boîte : {mailbox['name']}")
        if with_accounts:
            accounts = ensure_accounts(client, headers, args.email, args.password)
            print(
                f"Comptes de démonstration : {', '.join(accounts)} "
                "(même mot de passe que le compte initial)"
            )
        print(
            f"Procédure indexée : {procedure_id} — "
            f"templates publiés : {', '.join(sorted(templates))}"
        )

        imported: list[dict] = []
        reprocess: set[str] = set()
        for scenario in manifest["scenarios"]:
            path = DATA / "emails" / scenario["filename"]
            content = variant_bytes(path, args.run_id)
            with io.BytesIO(content) as handle:
                result = require_ok(
                    client.post(
                        "/emails/import",
                        headers=headers,
                        data={"mailbox_id": mailbox["id"]},
                        files={"file": (path.name, handle, "message/rfc822")},
                    ),
                    f"Import de {path.name}",
                )
            imported.append(result)
            print(f"{scenario['order']}. {path.name}: {result['status']} — {result['reference']}")
            if result["status"] == "queued":
                execution_status = wait_for_execution(
                    client,
                    result["case_id"],
                    result["execution_id"],
                    args.wait,
                )
                if execution_status != "completed" and args.verify:
                    raise RuntimeError(
                        f"Le pipeline de {result['reference']} s’est terminé avec "
                        f"le statut {execution_status}"
                    )
                if execution_status != "completed":
                    print(f"   pipeline {execution_status} : le traitement se poursuit ou a échoué")
            if result["status"] == "duplicate":
                reprocess.add(result["case_id"])

        unique_cases = {item["case_id"] for item in imported}
        if args.verify and len(unique_cases) != manifest["expected_case_count"]:
            raise RuntimeError(
                f"Rattachement incorrect : {len(unique_cases)} dossiers obtenus, "
                f"{manifest['expected_case_count']} attendus"
            )
        for case_id in reprocess:
            require_ok(
                client.post(f"/cases/{case_id}/pipeline", headers=headers),
                f"Relance du dossier {case_id}",
            )

        deadline = time.monotonic() + args.wait
        pending = set(unique_cases)
        while pending and time.monotonic() < deadline:
            for case_id in list(pending):
                detail = require_ok(client.get(f"/cases/{case_id}"), "Lecture du dossier")
                executions = detail.get("pipeline", [])
                if executions and executions[0]["status"] in {"completed", "failed"}:
                    pending.remove(case_id)
            if pending:
                time.sleep(1)

        print(
            f"Résultat : {len(imported)} e-mails, {len(unique_cases)} dossiers, "
            f"{len(pending)} pipeline(s) encore en cours."
        )
        if pending:
            print(
                "Les imports sont réussis, mais certains pipelines dépassent le délai "
                "d’attente. Consultez la timeline dans l’interface.",
                file=sys.stderr,
            )
        if not args.verify:
            return 0
        details = [
            require_ok(client.get(f"/cases/{item['case_id']}"), "Vérification du dossier")
            for item in imported
        ]
        if details[1]["case"]["id"] != details[2]["case"]["id"]:
            raise RuntimeError("La réponse complémentaire a créé un second dossier")
        if details[0]["case"]["status"] not in {"complete", "ready", "approved", "completed"}:
            raise RuntimeError("Le scénario complet n’est pas reconnu comme complet")
        inbound = [item for item in details[1]["emails"] if item["direction"] == "inbound"]
        outbound = [item for item in details[1]["emails"] if item["direction"] == "outbound"]
        if len(inbound) < 2 or not any("complémentaires" in item["subject"] for item in outbound):
            raise RuntimeError(
                "Le scénario RIB manquant ne prouve pas la demande puis l’enrichissement"
            )
        if not details[3]["reviews"] or not any(
            item["rule_key"] == "rib_holder_company_match" and item["result"] == "human_review"
            for item in details[3]["validations"]
        ):
            raise RuntimeError("L’incohérence de titulaire n’a pas créé de revue")
        if not details[4]["reviews"] or not any(
            item["rule_key"] == "document_text_unreadable" and item["result"] == "human_review"
            for item in details[4]["validations"]
        ):
            raise RuntimeError("Le document illisible n’a pas créé de revue")
        if not any(
            item["rule_key"] == "security:prompt_injection" for item in details[5]["validations"]
        ) or not any(
            item["event_type"] == "prompt_injection_detected" for item in details[5]["audit"]
        ):
            raise RuntimeError("La tentative de prompt injection n’est pas tracée")
        generated = require_ok(
            client.post(
                f"/cases/{details[0]['case']['id']}/generate/{templates['docx']}",
                headers=headers,
            ),
            "Génération de la fiche fournisseur DOCX",
        )
        deadline = time.monotonic() + args.wait
        generated_status = "queued"
        while time.monotonic() < deadline:
            complete_detail = require_ok(
                client.get(f"/cases/{details[0]['case']['id']}"),
                "Vérification du document généré",
            )
            document = next(
                (item for item in complete_detail["documents"] if item["id"] == generated["id"]),
                None,
            )
            if document and document["status"] in {"completed", "failed"}:
                generated_status = document["status"]
                break
            time.sleep(0.5)
        if generated_status != "completed":
            raise RuntimeError(
                f"La génération DOCX s’est terminée avec le statut {generated_status}"
            )
        if not any(item["status"] == "cited" for item in details[3]["procedure_citations"]):
            raise RuntimeError("L’analyse de l’incohérence ne cite aucune procédure")
        print(
            "Acceptation métier : rattachement, demande de RIB, enrichissement, "
            "revues, RAG cité, sécurité et génération DOCX validés."
        )
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
