from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import models, workers
from app.database import Base


def mailbox(organization_id: str, name: str, status: str) -> models.Mailbox:
    return models.Mailbox(
        organization_id=organization_id,
        name=name,
        email_address=f"{name}@example.test",
        provider="custom",
        host="imap.example.test",
        port=993,
        smtp_host="smtp.example.test",
        smtp_port=465,
        username=f"{name}@example.test",
        encrypted_password="encrypted",
        status=status,
        sync_enabled=True,
    )


def test_scheduler_only_queues_authorized_mailboxes(monkeypatch) -> None:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as db:
        organization = models.Organization(name="Scheduler", slug="scheduler")
        db.add(organization)
        db.flush()
        connected = mailbox(organization.id, "connected", "connected")
        simulated = mailbox(organization.id, "simulated", "connected_simulated")
        pending = mailbox(organization.id, "pending", "pending")
        revoked = mailbox(organization.id, "revoked", "failed")
        db.add_all([connected, simulated, pending, revoked])
        db.commit()

    monkeypatch.setattr("app.database.SessionLocal", factory)
    queued: list[str] = []

    class Result:
        id = "task"

    def delay(mailbox_id: str) -> Result:
        queued.append(mailbox_id)
        return Result()

    monkeypatch.setattr(workers.sync_one_mailbox, "delay", delay)
    result = workers.sync_mailboxes.run()
    assert result["queued"] == 2
    assert set(queued) == {connected.id, simulated.id}
