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


@pytest.mark.parametrize("service", ["backup", "backup-schedule", "restore", "updater"])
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
            # Each one by the shell its first line names: sh cannot read what bash can.
            shell = "bash" if "bash" in path.read_text(encoding="utf-8").splitlines()[0] else "sh"
            subprocess.run([shell, "-n", str(path)], check=True, capture_output=True)
    except FileNotFoundError:
        pytest.skip("no sh on this machine")


def test_init_puts_the_scripts_of_the_image_in_the_volume(tmp_path: Path) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    (volume / "restore.sh").write_text("of an older version", encoding="utf-8")
    assert install_tools(TOOLS, volume) == ["backup.sh", "restore.sh", "schedule.sh", "update.sh"]
    for name in ("backup.sh", "restore.sh", "schedule.sh", "update.sh"):
        assert (volume / name).read_bytes() == (TOOLS / name).read_bytes()
    assert list(volume.glob(".*.tmp")) == []


def test_a_start_cut_short_does_not_block_the_next_one(tmp_path: Path) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    left = volume / ".restore.sh.tmp"
    left.write_text("half", encoding="utf-8")
    left.chmod(0o444)
    assert install_tools(TOOLS, volume) == ["backup.sh", "restore.sh", "schedule.sh", "update.sh"]
    assert list(volume.glob(".*.tmp")) == []


def test_a_volume_that_cannot_be_written_is_said_and_does_not_stop_the_start(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    volume = tmp_path / "tools"
    volume.mkdir()
    # A directory where the script should go: the rename fails, as on a volume of root.
    (volume / "backup.sh").mkdir()
    (volume / "backup.sh" / "kept").write_text("", encoding="utf-8")
    assert install_tools(TOOLS, volume) == ["restore.sh", "schedule.sh", "update.sh"]
    assert "backup.sh non déposé" in capsys.readouterr().err


def test_an_installation_without_the_volume_is_left_alone(tmp_path: Path) -> None:
    # The Compose file of 0.9 has no « tools » volume and carries its own scripts.
    assert install_tools(TOOLS, tmp_path / "absent") == []
    assert install_tools(tmp_path / "absent", tmp_path) == []


def _service(name: str) -> str:
    body = re.search(rf"^  {name}:\n(?:(?:    .*)?\n)+", COMPOSE, flags=re.MULTILINE)
    assert body, name
    return body.group(0)


def test_backups_are_scheduled_by_default_without_any_access_to_docker() -> None:
    schedule = _service("backup-schedule")
    # No profile: it starts with the installation. Root on the server is not its price.
    assert "profiles:" not in schedule
    assert "docker.sock" not in schedule
    # What it reads, it cannot change; it writes its archives and its own state only.
    assert "secrets:/run/mailpilot:ro" in schedule
    assert "minio-data:/documents:ro" in schedule
    assert "backup-state:/state" in schedule
    assert "BACKUP_AT: ${BACKUP_AT:-03:00}" in schedule
    assert "BACKUP_KEEP: ${BACKUP_KEEP:-7}" in schedule


def _bash(function: str, *arguments: str) -> subprocess.CompletedProcess[str]:
    script = f'source tools/schedule.sh && {function} "$@"'
    try:
        done = subprocess.run(
            ["bash", "-c", script, function, *arguments],
            cwd=ROOT / "backend",
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        pytest.skip("no bash on this machine")
    assert not done.stderr, done.stderr
    return done


def _due(at: str, now: str, last_day: str, today: str) -> bool:
    return _bash("due", at, now, last_day, today).returncode == 0


def test_a_backup_is_owed_once_a_day_once_its_hour_has_come() -> None:
    assert _due("03:00", "03:00", "2026-12-27", "2026-12-28")
    assert _due("03:00", "14:25", "2026-12-27", "2026-12-28")
    # Not before its hour, not twice the same day, never when switched off.
    assert not _due("03:00", "02:59", "2026-12-27", "2026-12-28")
    assert not _due("03:00", "14:25", "2026-12-28", "2026-12-28")
    assert not _due("off", "14:25", "2026-12-27", "2026-12-28")


@pytest.mark.parametrize(
    ("written", "read"),
    [("03:00", "03:00"), ("3:00", "03:00"), ("9:30", "09:30"), ("23:59", "23:59"), ("off", "off")]
    + [(wrong, "") for wrong in ("25:00", "12:60", "", "midi", "3h", "03:00:00")],
)
def test_an_hour_written_loosely_is_read_and_a_wrong_one_is_refused(
    written: str, read: str
) -> None:
    # « 3:00 » compared as text would never come: no backup, and nothing said.
    assert _bash("hour_of", written).stdout.strip() == read


@pytest.mark.parametrize(
    ("written", "read"),
    [("7", "7"), ("1", "1"), ("30", "30")]
    + [(wrong, "") for wrong in ("0", "00", "-1", "14j", "")],
)
def test_a_count_that_would_empty_the_folder_is_refused(written: str, read: str) -> None:
    # « 00 » given to head -n -00 lists every archive: all of them would go.
    assert _bash("count_of", written).stdout.strip() == read


def test_only_scheduled_archives_are_ever_removed() -> None:
    schedule = (TOOLS / "schedule.sh").read_text(encoding="utf-8")
    removals = [line.strip() for line in schedule.splitlines() if "rm -f" in line]
    assert removals, "the rotation is gone"
    for line in removals:
        # An archive made by hand, or before an update, is named mailpilot-….tar.
        assert any(
            name in line for name in ("auto-mailpilot", '"$old"', '"$file"', "$state", "$log")
        ), line
    assert "find /backups -maxdepth 1 -name 'auto-mailpilot-*.tar' | sort" in schedule
    # The one just written is set apart before anything is removed.
    assert 'archives | grep -vxF "$file" | head -n "-$((keep - 1))"' in schedule


def test_the_backup_leaves_nothing_behind_in_a_container_that_stays() -> None:
    backup = (TOOLS / "backup.sh").read_text(encoding="utf-8")
    assert """trap 'cd / && rm -rf "$work"' EXIT""" in backup


def test_the_update_does_not_recreate_the_service_from_its_container() -> None:
    # From the updater, « . » is /project: the archives would land in another folder of
    # the host. The loop sees its script change and starts again by itself.
    assert "backup-schedule" not in (TOOLS / "update.sh").read_text(encoding="utf-8")
    assert '!= "$mine" ]; then exit 0; fi' in (TOOLS / "schedule.sh").read_text(encoding="utf-8")


def test_the_update_says_it_runs_before_it_takes_the_request() -> None:
    # Taken first, a reader would find no request and the ending of the update before.
    script = (TOOLS / "update.sh").read_text(encoding="utf-8")
    assert script.index("echo running > /state/status") < script.index(
        "mv /state/request /state/handled"
    )
