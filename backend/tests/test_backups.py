"""What the scheduled backups tell the application, and what it tells administrators."""

from pathlib import Path

from sqlalchemy.orm import Session

from app import backups
from tests.test_updates import _organization

NOW = 1_800_000_000.0
STOPPED = {"installed": True, "enabled": True, "alive": False, "last": None, "failure": None}


def _state(folder: Path, **files: str) -> Path:
    for name, content in files.items():
        (folder / name).write_text(content, encoding="utf-8")
    return folder


def test_an_installation_without_the_service_says_so(tmp_path: Path) -> None:
    # An installation that kept its older Compose file: nothing is written there.
    state = backups.backup_state(tmp_path / "absent", NOW)
    assert state == {
        "installed": False,
        "alive": False,
        "enabled": False,
        "at": None,
        "keep": None,
        "problem": "",
        "last": None,
        "failure": None,
    }


def test_the_last_backup_and_its_schedule_are_read(tmp_path: Path) -> None:
    _state(
        tmp_path,
        heartbeat=str(int(NOW) - 20),
        schedule="at=03:00\nkeep=7\nproblem=\n",
        last="at=2026-12-28T02:00:04Z\nfile=auto-mailpilot-20261228-030004.tar\nsize=143360\n",
    )
    state = backups.backup_state(tmp_path, NOW)
    assert state["installed"] and state["alive"] and state["enabled"]
    assert (state["at"], state["keep"], state["problem"]) == ("03:00", 7, "")
    assert state["last"] == {
        "at": "2026-12-28T02:00:04Z",
        "file": "auto-mailpilot-20261228-030004.tar",
        "size": 143360,
    }
    assert state["failure"] is None


def test_a_failure_is_read_with_what_the_backup_said(tmp_path: Path) -> None:
    _state(
        tmp_path,
        heartbeat=str(int(NOW) - 20),
        schedule="at=03:00\nkeep=7\nproblem=\n",
        failure="at=2026-12-28T02:00:04Z\n1/3 Base de données\npg_dump: error: no route\n"
        "tar: ./mailpilot/3f2a-org/cases/9/contrat-dupont.pdf: Cannot open: Permission denied\n",
    )
    # A line of tar names a document of one organization: it is not shown to the others.
    assert backups.backup_state(tmp_path, NOW)["failure"] == {
        "at": "2026-12-28T02:00:04Z",
        "detail": ["1/3 Base de données", "pg_dump: error: no route"],
    }


def test_switched_off_a_stopped_loop_and_a_long_round_are_told_apart(tmp_path: Path) -> None:
    _state(tmp_path, heartbeat=str(int(NOW) - 20), schedule="at=off\nkeep=7\nproblem=\n")
    off = backups.backup_state(tmp_path, NOW)
    assert off["alive"] and not off["enabled"] and off["at"] is None
    # A loop that stopped writing is not alive, whatever it wrote before.
    _state(tmp_path, heartbeat=str(int(NOW) - 600))
    assert not backups.backup_state(tmp_path, NOW)["alive"]
    # In a round, it writes nothing for as long as the backup lasts: still alive.
    _state(tmp_path, running=str(int(NOW) - 600))
    assert backups.backup_state(tmp_path, NOW)["alive"]
    _state(tmp_path, running=str(int(NOW) - 6 * 3600))
    assert not backups.backup_state(tmp_path, NOW)["alive"]


def test_what_cannot_be_read_never_raises(tmp_path: Path) -> None:
    _state(tmp_path, heartbeat="²", schedule="keep=²\n", last="at=a\nfile=b\nsize=²\n")
    assert backups.backup_state(tmp_path, NOW)["last"] is None
    _state(tmp_path, heartbeat="soon", schedule="keep=many\n", last="size=big\n", failure="at=\n")
    state = backups.backup_state(tmp_path, NOW)
    assert state["installed"] and not state["alive"]
    assert state["keep"] is None and state["last"] is None and state["failure"] is None


def test_administrators_are_told_of_a_failure_once_a_day(database_engine, tmp_path: Path) -> None:
    sent: list[tuple[list[str], str, str]] = []

    def send(db, mailbox, recipients, subject, body) -> None:
        sent.append((recipients, subject, body))

    failing = {
        "at": "2026-12-28T02:00:04Z",
        "detail": ["pg_dump: error: no route"],
    }
    last = {"at": "2026-12-27T02:00:04Z", "file": "auto-mailpilot-1.tar", "size": 1}
    with Session(database_engine) as db:
        _organization(db, "acme")
        assert backups.notify_failure(db, {"failure": None, "last": last}, send) == []
        first = backups.notify_failure(db, {"failure": failing, "last": last}, send)
        assert [item["status"] for item in first] == ["sent"]
        recipients, subject, body = sent[0]
        assert recipients == ["admin@acme.example"]
        assert "sauvegarde" in subject.lower()
        assert backups.notify_stopped(db, {**STOPPED, "alive": True}, "2026-12-28", send) == []
        # What failed, and what is still there to restore.
        assert "pg_dump: error: no route" in body and "auto-mailpilot-1.tar" in body
        # Tried again every hour, it fails again: the same day, nothing more is sent.
        later = {**failing, "at": "2026-12-28T05:00:09Z"}
        assert backups.notify_failure(db, {"failure": later, "last": last}, send) == []
        assert len(sent) == 1
        # Still failing the next day: told again.
        tomorrow = {**failing, "at": "2026-12-29T02:00:04Z"}
        backups.notify_failure(db, {"failure": tomorrow, "last": None}, send)
        assert len(sent) == 2 and "Aucune sauvegarde planifiée" in sent[1][2]
        # A service that stopped fails at nothing: it is said too, once a day.
        backups.notify_stopped(db, STOPPED, "2026-12-29", send)
        assert backups.notify_stopped(db, STOPPED, "2026-12-29", send) == []
        assert len(sent) == 3 and "docker compose up -d backup-schedule" in sent[2][2]
        # Switched off, or absent from the installation: nothing stopped.
        assert backups.notify_stopped(db, {**STOPPED, "enabled": False}, "2026-12-30", send) == []
        assert backups.notify_stopped(db, {**STOPPED, "installed": False}, "2026-12-30", send) == []


def test_each_organization_is_told_through_its_own_administrators(database_engine) -> None:
    sent: list[list[str]] = []
    failing = {"at": "2026-12-28T02:00:04Z", "detail": ["pg_dump: error: no route"]}
    with Session(database_engine) as db:
        _organization(db, "acme")
        _organization(db, "globex")
        backups.notify_failure(
            db,
            {"failure": failing, "last": None},
            lambda db, mailbox, recipients, subject, body: sent.append(recipients),
        )
    assert sorted(sent) == [["admin@acme.example"], ["admin@globex.example"]]
