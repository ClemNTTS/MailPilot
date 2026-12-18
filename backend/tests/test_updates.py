from app import updates


class Cache:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}
        self.ttl: dict[str, int] = {}

    def get(self, key: str) -> str | None:
        return self.values.get(key)

    def set(self, key: str, value: str, ex: int) -> None:
        self.values[key], self.ttl[key] = value, ex


RELEASE = {"version": "0.3.0", "url": "https://example.test/r", "published_at": "2026-12-01"}


def test_only_a_strictly_newer_release_is_an_update() -> None:
    assert updates.is_newer("0.3.0", "0.2.1")
    assert updates.is_newer("v0.10.0", "0.9.9")
    assert not updates.is_newer("0.2.1", "0.2.1")
    assert not updates.is_newer("0.2.0", "0.2.1")
    assert not updates.is_newer("nightly", "0.2.1")


def test_status_gives_the_commands_only_when_an_update_exists() -> None:
    available = updates.status(RELEASE, "0.2.1")
    assert available["update_available"] and available["latest"] == "0.3.0"
    assert available["commands"][0].endswith("run --rm backup")
    current = updates.status(RELEASE, "0.3.0")
    assert not current["update_available"] and current["commands"] == []
    unknown = updates.status(None, "0.3.0")
    assert unknown["latest"] is None and not unknown["update_available"]


def test_release_is_asked_once_then_served_from_cache() -> None:
    cache, calls = Cache(), []

    def fetch() -> dict:
        calls.append(1)
        return RELEASE

    assert updates.latest_release(fetch, cache) == RELEASE
    assert updates.latest_release(fetch, cache) == RELEASE
    assert len(calls) == 1 and cache.ttl[updates.CACHE_KEY] == 43_200


def test_an_unreachable_registry_is_remembered_briefly_and_never_raises() -> None:
    cache = Cache()

    def fetch() -> dict:
        raise OSError("offline")

    assert updates.latest_release(fetch, cache) is None
    assert cache.ttl[updates.CACHE_KEY] == 3_600
    assert updates.latest_release(fetch, cache) is None


def test_latest_release_is_read_from_the_public_listing() -> None:
    class Reply:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"tag_name": "v0.3.0", "html_url": "https://example.test/r"}

    seen: dict = {}

    def get(url: str, **kwargs):
        seen.update(url=url, **kwargs)
        return Reply()

    assert updates.fetch_latest(get)["version"] == "0.3.0"
    assert seen["url"].endswith("/releases/latest")
    # Nothing identifying the installation leaves it.
    assert seen["headers"]["user-agent"] == "MailPilot" and "json" not in seen


def test_self_update_needs_a_live_updater_and_an_unpinned_version(tmp_path) -> None:
    absent = updates.self_update_state(tmp_path, 1_000.0, "latest")
    assert absent == {
        "installed": False,
        "pinned": False,
        "available": False,
        "state": "idle",
        "requested": False,
        "log": [],
    }
    (tmp_path / "heartbeat").write_text("990")
    (tmp_path / "status").write_text("done\n")
    (tmp_path / "log").write_text("\n".join(f"line {index}" for index in range(40)))
    live = updates.self_update_state(tmp_path, 1_000.0, "latest")
    assert live["available"] and live["state"] == "done" and len(live["log"]) == 15
    assert not updates.self_update_state(tmp_path, 1_000.0, "0.2.1")["available"]
    # An updater that stopped answering is not trusted with a request.
    assert not updates.self_update_state(tmp_path, 2_000.0, "latest")["installed"]


def _organization(db, slug: str, mailbox_status: str | None = "connected"):
    from app import models

    organization = models.Organization(name=slug, slug=slug)
    db.add(organization)
    db.flush()
    for name, role, active, service in [
        ("admin", "admin", True, False),
        ("former", "admin", False, False),
        ("key", "admin", True, True),
        ("operator", "operator", True, False),
    ]:
        db.add(
            models.User(
                organization_id=organization.id,
                email=f"{name}@{slug}.example",
                full_name=name,
                password_hash="x",
                role=role,
                is_active=active,
                is_service=service,
            )
        )
    if mailbox_status:
        db.add(
            models.Mailbox(
                organization_id=organization.id,
                name="Boîte",
                email_address=f"box@{slug}.example",
                host="imap.example",
                username="box",
                encrypted_password="x",
                status=mailbox_status,
            )
        )
    db.commit()
    return organization


def test_administrators_are_emailed_once_per_version() -> None:
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.database import Base

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    sent: list[tuple[list[str], str, str]] = []

    def send(db, mailbox, recipients, subject, body) -> None:
        if mailbox.email_address.startswith("box@broken"):
            raise OSError("smtp down")
        sent.append((recipients, subject, body))

    with Session(engine) as db:
        _organization(db, "acme")
        _organization(db, "nomailbox", mailbox_status=None)
        _organization(db, "broken")
        assert updates.notify_administrators(db, RELEASE, "0.3.0", send) == []
        assert updates.notify_administrators(db, None, "0.2.1", send) == []
        first = updates.notify_administrators(db, RELEASE, "0.2.1", send)
        assert {item["organization"]: item["status"] for item in first} == {
            "acme": "sent",
            "nomailbox": "skipped",
            "broken": "failed",
        }
        # Only the active, human administrators of that organization are written to.
        assert sent[0][0] == ["admin@acme.example"]
        assert "0.3.0" in sent[0][1] and "docker compose pull" in sent[0][2]
        again = updates.notify_administrators(db, RELEASE, "0.2.1", send)
        assert "acme" not in {item["organization"] for item in again} and len(sent) == 1
        newer = {**RELEASE, "version": "0.4.0"}
        updates.notify_administrators(db, newer, "0.2.1", send, self_update=True)
        assert len(sent) == 2 and "bouton « Mettre à jour »" in sent[1][2]
