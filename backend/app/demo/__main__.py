"""Load the demonstration into a running installation: ``python -m app.demo``.

Runs inside the API container, signs in with the account created at first start and
imports the scenarios. Outgoing replies go to the local mail catcher of the ``demo``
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
        print(
            "Si le mot de passe du compte initial a été changé, relancez avec "
            "--email et --password.",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
