"""Backup, restore and update live in the image; the installation file only names them."""

import re
import subprocess
from pathlib import Path

import pytest

from app.first_boot import install_tools

ROOT = Path(__file__).parents[2]
TOOLS = ROOT / "backend" / "tools"
COMPOSE = (ROOT / "deploy" / "docker-compose.yml").read_text(encoding="utf-8")


def test_the_installation_file_carries_no_script() -> None:
    # A script inline is a block scalar handed to a shell, or Compose's doubled dollar.
    assert "$$" not in COMPOSE
    assert not re.search(r'entrypoint: \[".*sh", "-c"', COMPOSE)
    assert not re.search(r"^ +command:\n +- \|", COMPOSE, flags=re.MULTILINE)
    blocks = re.findall(r"^  ([\w-]+):\n    content: \|", COMPOSE, flags=re.MULTILINE)
    # The only content written in the file is a configuration: the HTTPS proxy's.
    assert blocks == ["caddyfile"]


@pytest.mark.parametrize("service", ["backup", "restore", "updater"])
def test_each_tool_is_a_script_of_the_image(service: str) -> None:
    body = re.search(rf"^  {service}:\n(?:(?:    .*)?\n)+", COMPOSE, flags=re.MULTILINE)
    assert body, service
    script = re.search(r'entrypoint: \["(?:ba)?sh", "/tools/([\w-]+\.sh)"\]', body.group(0))
    assert script, f"{service} does not run a script of /tools"
    assert (TOOLS / script.group(1)).is_file()
    assert "tools:/tools:ro" in body.group(0)


def test_nothing_shipped_can_be_told_to_break_a_restore() -> None:
    shipped = COMPOSE + "".join(path.read_text(encoding="utf-8") for path in TOOLS.glob("*.sh"))
    assert "MAILPILOT_RESTORE_FAIL_AT" not in shipped
    assert "MAILPILOT_RESTORE_CUT_AT" not in shipped
    assert "pour un essai" not in shipped
    # The named points are there, and do nothing.
    restore = (TOOLS / "restore.sh").read_text(encoding="utf-8")
    assert "checkpoint() { :; }" in restore
    assert restore.count("\n  checkpoint ") + restore.count("\n    checkpoint ") == 4


def test_the_scripts_have_unix_line_endings_and_parse() -> None:
    for path in sorted(TOOLS.glob("*.sh")):
        assert b"\r" not in path.read_bytes(), f"{path.name} would not run in the image"
    try:
        for path in sorted(TOOLS.glob("*.sh")):
            subprocess.run(["sh", "-n", str(path)], check=True, capture_output=True)
    except FileNotFoundError:
        pytest.skip("no sh on this machine")


def test_init_puts_the_scripts_of_the_image_in_the_volume(tmp_path: Path) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    (volume / "restore.sh").write_text("of an older version", encoding="utf-8")
    assert install_tools(TOOLS, volume) == ["backup.sh", "restore.sh", "update.sh"]
    for name in ("backup.sh", "restore.sh", "update.sh"):
        assert (volume / name).read_bytes() == (TOOLS / name).read_bytes()
    assert list(volume.glob(".*.tmp")) == []


def test_a_start_cut_short_does_not_block_the_next_one(tmp_path: Path) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    left = volume / ".restore.sh.tmp"
    left.write_text("half", encoding="utf-8")
    left.chmod(0o444)
    assert install_tools(TOOLS, volume) == ["backup.sh", "restore.sh", "update.sh"]
    assert list(volume.glob(".*.tmp")) == []


def test_a_volume_that_cannot_be_written_is_said_and_does_not_stop_the_start(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    # A directory where the script should go: the rename fails, as on a volume of root.
    (volume / "backup.sh").mkdir()
    (volume / "backup.sh" / "kept").write_text("", encoding="utf-8")
    assert install_tools(TOOLS, volume) == ["restore.sh", "update.sh"]
    assert "backup.sh non déposé" in capsys.readouterr().err


def test_an_installation_without_the_volume_is_left_alone(tmp_path: Path) -> None:
    # The Compose file of 0.9 has no « tools » volume and carries its own scripts.
    assert install_tools(TOOLS, tmp_path / "absent") == []
    assert install_tools(tmp_path / "absent", tmp_path) == []
