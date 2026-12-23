"""Write the API contract, as the frontend's generated types read it.

    python -m app.openapi_export > ../frontend/openapi.json

The application version is left out: the contract must not change with each release.
"""

import json
import sys

from .main import app


def contract() -> str:
    schema = app.openapi()
    schema["info"]["version"] = "-"
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    sys.stdout.buffer.write(contract().encode("utf-8"))
