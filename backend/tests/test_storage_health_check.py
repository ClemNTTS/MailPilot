"""The storage server's health check must not depend on what its password looks like.

The password is drawn from an alphabet that holds a dash. Handed to ``mc alias set`` as an
argument, a password starting with one is read as an option: the check then fails for good
while the server is up, and one new installation in sixty-four never starts.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
COMPOSE_FILES = ["deploy/docker-compose.yml", "docker-compose.yml"]


def storage_health_check(compose_file: str) -> str:
    text = (ROOT / compose_file).read_text(encoding="utf-8")
    service = re.search(r"^  minio:\n(?:(?:    .*)?\n)+", text, flags=re.MULTILINE)
    assert service, f"no minio service in {compose_file}"
    check = re.search(r"^      test: (.+)$", service.group(0), flags=re.MULTILINE)
    assert check, f"no health check on minio in {compose_file}"
    return check.group(1)


@pytest.mark.parametrize("compose_file", COMPOSE_FILES)
def test_health_check_reads_no_password(compose_file: str) -> None:
    check = storage_health_check(compose_file)

    assert "PASSWORD" not in check.upper()
    assert "alias set" not in check


@pytest.mark.parametrize("compose_file", COMPOSE_FILES)
def test_health_check_still_asks_the_server(compose_file: str) -> None:
    assert "mc ready" in storage_health_check(compose_file)
