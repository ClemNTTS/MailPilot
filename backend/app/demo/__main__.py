"""Load the demonstration into a running installation: ``python -m app.demo``.

Runs inside the API container, signs in with an administrator (``--email`` and
``--password``; the account of an older install is found alone) and imports the
scenarios. The dashboard's button does the same without a terminal. Outgoing replies go to the local mail catcher of the ``demo``
Compose profile, never to a real recipient.
"""

import os
import sys

import httpx

from ..first_boot import DEFAULT_ADMIN_EMAIL, resolve, secrets_directory
from .loader import main


def packaged_defaults(environ: dict[str, str]) -> dict[str, object]:
    resolved = resolve(environ, secrets_directory(environ))
    defaults: dict[str, object] = {
        "api": "http://localhost:8000/api/v1",
        "email": resolved.get("INITIAL_ADMIN_EMAIL") or DEFAULT_ADMIN_EMAIL,
        "local_mailpit": True,
        "wait": 300,
    }
    if resolved.get("INITIAL_ADMIN_PASSWORD"):
        defaults["password"] = resolved["INITIAL_ADMIN_PASSWORD"]
    return defaults


def run(argv: list[str]) -> int:
    try:
        return main(argv, packaged_defaults(dict(os.environ)))
    except (RuntimeError, httpx.HTTPError) as error:
        print(f"Chargement de la démonstration interrompu : {error}", file=sys.stderr)
        if "boîte de réception" in str(error):
            # Started with MAIL_CATCHER=0: neither the account nor the button would help.
            return 1
        print(
            "Indiquez le compte administrateur avec --email et --password, ou utilisez "
            "le bouton « Charger les exemples » du tableau de bord.",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
