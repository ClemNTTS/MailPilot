"""Passwords: invitations, provisional passwords, forgotten ones, and the links for them."""

# ruff: noqa: F811  (fixtures are imported, then named as arguments)
import re
from datetime import timedelta

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker
from test_application_sender_trial import Outbox
from test_first_run import client, factory  # noqa: F401  (fixtures)
from test_permissions import routes

from app import main, models, passwords, sender
from app.auth import password_router
from app.api.dependencies import BEFORE_OWN_PASSWORD
from app.database import settings, utcnow
from app.security import cipher, hash_password, verify_password

OWN = "une phrase longue et rien qu’à moi"
PROVISIONAL = "provisoire-donné-par-l-admin"
ADMIN_PASSWORD = "A-long-enough-passphrase-1"
SAME_ANSWER = {"ok": True}


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Outbox:
    box = Outbox()
    monkeypatch.setattr(sender, "_smtp_login", box.login)
    monkeypatch.setattr(sender, "resolve", lambda host: [])
    return box


@pytest.fixture
def world(factory: sessionmaker, monkeypatch: pytest.MonkeyPatch) -> sessionmaker:
    """An organization, its administrator, and no sending account yet."""
    monkeypatch.setattr(settings, "fernet_key", Fernet.generate_key().decode())
    with factory() as db:
        organization = models.Organization(name="Cabinet Martin", slug="martin")
        db.add(organization)
        db.flush()
        db.add(
            models.User(
                organization_id=organization.id,
                email="admin@martin.example",
                full_name="Virginie Martin",
                password_hash=hash_password(ADMIN_PASSWORD),
                role="admin",
            )
        )
        db.commit()
    return factory


def with_sender(factory: sessionmaker) -> None:
    with factory() as db:
        organization = db.scalars(select(models.Organization)).one()
        row = models.OrganizationSettings(organization_id=organization.id)
        row.sender_host = "smtp.martin.example"
        row.sender_port = 587
        row.sender_username = "mailpilot"
        row.sender_password_encrypted = cipher().encrypt(b"smtp-secret").decode()
        row.sender_from_address = "mailpilot@martin.example"
        db.add(row)
        db.commit()


def sign_in(client: TestClient, email: str, password: str) -> TestClient:
    answer = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert answer.status_code == 200, answer.text
    client.headers.update({"x-csrf-token": client.cookies["csrf_token"]})
    return client


def as_admin(client: TestClient) -> TestClient:
    return sign_in(client, "admin@martin.example", ADMIN_PASSWORD)


def link_in(message) -> str:
    """The secret of the link a message carries."""
    found = re.search(r"/reset-password#token=([\w-]+)", message.get_content())
    assert found, message.get_content()
    return found.group(1)


def create(client: TestClient, **more: str) -> dict:
    body = {"email": "paul@martin.example", "full_name": "Paul Durand", "role": "operator"}
    answer = client.post("/api/v1/users", json=body | more)
    assert answer.status_code == 200, answer.text
    return answer.json()


# --- A provisional password ---------------------------------------------------------


def test_without_a_sending_account_a_new_account_needs_a_provisional_password(
    client: TestClient, world: sessionmaker
) -> None:
    as_admin(client)
    assert client.get("/api/v1/users/password-options").json() == {"links": False}
    refused = client.post(
        "/api/v1/users",
        json={"email": "paul@martin.example", "full_name": "Paul", "role": "operator"},
    )
    assert refused.status_code == 422 and refused.json()["code"] == "password_required"

    # A provisional password is passed on by hand: the name or the address is refused.
    obvious = client.post(
        "/api/v1/users",
        json={
            "email": "paul@martin.example",
            "full_name": "Paul",
            "role": "operator",
            "password": "paul@martin.example",
        },
    )
    assert (obvious.status_code, obvious.json()["code"]) == (400, "password_too_obvious")

    made = create(client, password=PROVISIONAL)
    assert made["must_change_password"] is True and made["invitation_pending"] is False


def test_a_provisional_account_reaches_nothing_but_the_change_of_its_password(
    client: TestClient, world: sessionmaker
) -> None:
    create(as_admin(client), password=PROVISIONAL)
    person = sign_in(TestClient(main.app), "paul@martin.example", PROVISIONAL)

    me = person.get("/api/v1/auth/me")
    assert me.status_code == 200 and me.json()["must_change_password"] is True
    # Every route that asks for an account, whatever its permission, bar the two allowed.
    asked = [(method, path) for method, path, guard in routes() if guard]
    assert len(asked) > 100
    for method, path in asked:
        if path in BEFORE_OWN_PASSWORD:
            continue
        url = re.sub(r"\{[^}]+\}", "x", path)
        answer = person.request(method, url, json={})
        assert answer.status_code == 403, (method, path, answer.status_code)
        assert answer.json()["code"] == "password_change_required", (method, path)

    changed = person.post(
        "/api/v1/auth/password", json={"current_password": PROVISIONAL, "new_password": OWN}
    )
    assert changed.status_code == 200, changed.text
    # The sessions opened with the provisional password are closed, the access token
    # still in hand included: sign in again.
    assert person.get("/api/v1/auth/me").status_code == 401
    assert person.post("/api/v1/auth/refresh").status_code == 401
    again = sign_in(TestClient(main.app), "paul@martin.example", OWN)
    assert again.get("/api/v1/auth/me").json()["must_change_password"] is False
    assert again.get("/api/v1/organization").status_code == 200


def test_an_administrator_who_gives_a_new_password_gives_a_provisional_one(
    client: TestClient, world: sessionmaker
) -> None:
    made = create(as_admin(client), password=PROVISIONAL)
    person = sign_in(TestClient(main.app), "paul@martin.example", PROVISIONAL)
    person.post(
        "/api/v1/auth/password", json={"current_password": PROVISIONAL, "new_password": OWN}
    )

    given = client.patch(f"/api/v1/users/{made['id']}", json={"password": "encore-un-provisoire"})

    assert given.json()["must_change_password"] is True
    # The session the person had open is held at once, without waiting for its token to end.
    again = sign_in(TestClient(main.app), "paul@martin.example", "encore-un-provisoire")
    assert again.get("/api/v1/organization").json()["code"] == "password_change_required"
    # One's own password is not changed here: the current one is asked for elsewhere.
    own = client.get("/api/v1/auth/me").json()
    mine = client.patch(f"/api/v1/users/{own['id']}", json={"password": "le-mien-que-je-choisis"})
    assert (mine.status_code, mine.json()["code"]) == (400, "own_password_elsewhere")


@pytest.mark.parametrize(
    "obvious",
    ["paul@martin.example", "PAUL@MARTIN.EXAMPLE", "Paul-Henri Durand", "paulhenridurand"],
)
def test_a_password_that_is_the_name_or_the_address_is_refused(
    client: TestClient, world: sessionmaker, obvious: str
) -> None:
    create(as_admin(client), password=PROVISIONAL, full_name="Paul-Henri Durand")
    person = sign_in(TestClient(main.app), "paul@martin.example", PROVISIONAL)

    refused = person.post(
        "/api/v1/auth/password", json={"current_password": PROVISIONAL, "new_password": obvious}
    )

    assert refused.status_code == 400 and refused.json()["code"] == "password_too_obvious"


def test_the_provisional_password_cannot_be_kept_as_ones_own(
    client: TestClient, world: sessionmaker
) -> None:
    create(as_admin(client), password=PROVISIONAL)
    person = sign_in(TestClient(main.app), "paul@martin.example", PROVISIONAL)
    refused = person.post(
        "/api/v1/auth/password",
        json={"current_password": PROVISIONAL, "new_password": PROVISIONAL},
    )
    assert refused.status_code == 400 and refused.json()["code"] == "password_unchanged"
    assert person.get("/api/v1/auth/me").json()["must_change_password"] is True


# --- An invitation ------------------------------------------------------------------


def test_with_a_sending_account_the_person_is_invited_to_choose_their_password(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    as_admin(client)
    assert client.get("/api/v1/users/password-options").json() == {"links": True}

    made = create(client)

    assert made["invitation_pending"] is True and made["must_change_password"] is False
    (message,) = outbox.sent
    assert message["To"] == "paul@martin.example"
    letter = message.get_content()
    # Who invites, to what, and with which identifier: it must not read like phishing.
    assert "72 heures" in letter and "Virginie Martin vous a créé un compte" in letter
    assert "Cabinet Martin" in letter and "votre adresse paul@martin.example" in letter
    secret = link_in(message)
    # Nobody signs in to it before, and the link is kept nowhere in clear.
    nobody = TestClient(main.app).post(
        "/api/v1/auth/login", json={"email": "paul@martin.example", "password": models.NO_PASSWORD}
    )
    assert nobody.status_code == 401
    with world() as db:
        link = db.scalars(select(models.PasswordLink)).one()
        assert link.purpose == "invitation" and secret not in link.token_hash
        assert link.expires_at - utcnow() > timedelta(hours=71)

    visitor = TestClient(main.app)
    read = visitor.post("/api/v1/auth/password/link", json={"token": secret})
    assert read.json() == {
        "purpose": "invitation",
        "email": "paul@martin.example",
        "full_name": "Paul Durand",
    }
    chosen = visitor.post(
        "/api/v1/auth/password/reset", json={"token": secret, "new_password": OWN}
    )
    assert chosen.json() == SAME_ANSWER
    person = sign_in(TestClient(main.app), "paul@martin.example", OWN)
    assert person.get("/api/v1/auth/me").json()["must_change_password"] is False
    listed = client.get("/api/v1/users").json()["items"]
    assert [item["invitation_pending"] for item in listed] == [False, False]


def test_an_invitation_that_cannot_leave_creates_no_account(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    outbox.failure = ConnectionRefusedError()
    answer = as_admin(client).post(
        "/api/v1/users",
        json={"email": "paul@martin.example", "full_name": "Paul", "role": "operator"},
    )
    assert answer.status_code == 502 and answer.json()["code"] == "password_link_not_sent"
    assert client.get("/api/v1/users").json()["total"] == 1


# --- Links --------------------------------------------------------------------------


def test_a_link_used_or_expired_is_refused_the_same_way_as_one_that_never_existed(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    create(as_admin(client))
    secret = link_in(outbox.sent[-1])
    visitor = TestClient(main.app)
    body = {"token": secret, "new_password": OWN}
    never = visitor.post("/api/v1/auth/password/reset", json={**body, "token": "x" * 43})
    assert never.status_code == 400 and never.json()["code"] == "password_link_invalid"

    assert visitor.post("/api/v1/auth/password/reset", json=body).status_code == 200
    used = visitor.post(
        "/api/v1/auth/password/reset", json={**body, "new_password": "un-autre-mot-de-passe"}
    )

    assert (used.status_code, used.json()["message"]) == (400, never.json()["message"])
    assert visitor.post("/api/v1/auth/password/link", json={"token": secret}).status_code == 400
    with world() as db:
        user = db.scalars(
            select(models.User).where(models.User.email == "paul@martin.example")
        ).one()
        assert verify_password(OWN, user.password_hash)

    # A new link, left to expire.
    visitor.post("/api/v1/auth/password/forgot", json={"email": "paul@martin.example"})
    late = link_in(outbox.sent[-1])
    with world() as db:
        waiting = db.scalars(
            select(models.PasswordLink).where(models.PasswordLink.used_at.is_(None))
        ).one()
        assert waiting.purpose == "reset"
        assert timedelta(minutes=59) < waiting.expires_at - utcnow() <= timedelta(hours=1)
        waiting.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    expired = visitor.post(
        "/api/v1/auth/password/reset", json={"token": late, "new_password": "trop-tard-pour-moi"}
    )
    assert (expired.status_code, expired.json()["message"]) == (400, never.json()["message"])


def test_a_newer_link_replaces_the_one_before(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    made = create(as_admin(client))
    first = link_in(outbox.sent[-1])

    sent = client.post(f"/api/v1/users/{made['id']}/password-link")

    assert sent.json() == {"purpose": "invitation", "valid_hours": 72}
    second = link_in(outbox.sent[-1])
    visitor = TestClient(main.app)
    assert visitor.post("/api/v1/auth/password/link", json={"token": first}).status_code == 400
    assert visitor.post("/api/v1/auth/password/link", json={"token": second}).status_code == 200


# --- A forgotten password -----------------------------------------------------------


def test_asking_for_a_link_answers_the_same_whether_the_account_exists_or_not(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    visitor = TestClient(main.app)
    assert visitor.get("/api/v1/auth/options").json() == {"password_reset": True}

    known = visitor.post("/api/v1/auth/password/forgot", json={"email": "admin@martin.example"})
    unknown = visitor.post("/api/v1/auth/password/forgot", json={"email": "nobody@martin.example"})

    assert (known.status_code, known.json()) == (200, SAME_ANSWER)
    assert (unknown.status_code, unknown.json()) == (200, SAME_ANSWER)
    assert sorted(known.headers.keys() - {"x-ratelimit-remaining", "x-correlation-id"}) == sorted(
        unknown.headers.keys() - {"x-ratelimit-remaining", "x-correlation-id"}
    )
    # Only the real account was written to.
    assert [message["To"] for message in outbox.sent] == ["admin@martin.example"]
    assert "une heure" in outbox.sent[0].get_content()
    # Asking again at once fills nobody's mailbox.
    visitor.post("/api/v1/auth/password/forgot", json={"email": "admin@martin.example"})
    assert len(outbox.sent) == 1


def test_a_stranger_who_knows_an_address_can_neither_cancel_an_invitation_nor_flood_it(
    client: TestClient, world: sessionmaker, outbox: Outbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    with_sender(world)
    create(as_admin(client))
    invitation = link_in(outbox.sent[-1])
    visitor = TestClient(main.app)
    monkeypatch.setattr(password_router, "ONE_LETTER_EVERY", timedelta(0))
    for _ in range(4):
        visitor.post("/api/v1/auth/password/forgot", json={"email": "paul@martin.example"})

    # Three letters an hour at most, and the invitation still opens.
    assert len(outbox.sent) == 1 + password_router.LETTERS_PER_HOUR
    assert (
        visitor.post("/api/v1/auth/password/link", json={"token": invitation}).json()["purpose"]
        == "invitation"
    )
    # Once a password is chosen, every link still waiting is void.
    visitor.post("/api/v1/auth/password/reset", json={"token": invitation, "new_password": OWN})
    later = link_in(outbox.sent[-1])
    assert visitor.post("/api/v1/auth/password/link", json={"token": later}).status_code == 400


def test_a_link_opens_nothing_for_a_deactivated_account(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    made = create(as_admin(client))
    secret = link_in(outbox.sent[-1])
    client.patch(f"/api/v1/users/{made['id']}", json={"is_active": False})
    refused = TestClient(main.app).post(
        "/api/v1/auth/password/reset", json={"token": secret, "new_password": OWN}
    )
    assert refused.status_code == 400 and refused.json()["code"] == "password_link_invalid"


def test_a_link_used_twice_at_the_same_instant_passes_once(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    create(as_admin(client))
    with world() as first, world() as second:
        link, _ = passwords.link_of(first, link_in(outbox.sent[-1]))  # type: ignore[misc]
        same = second.get(models.PasswordLink, link.id)
        assert passwords.use(first, link) is True
        first.commit()
        assert passwords.use(second, same) is False


def test_trying_links_is_limited(client: TestClient, world: sessionmaker) -> None:
    visitor = TestClient(main.app)
    answers = [
        visitor.post(
            "/api/v1/auth/password/reset", json={"token": f"{n:043d}", "new_password": OWN}
        ).status_code
        for n in range(11)
    ]
    assert answers == [400] * 10 + [429]


def test_a_deactivated_account_and_an_installation_without_sender_receive_nothing(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    visitor = TestClient(main.app)
    assert visitor.get("/api/v1/auth/options").json() == {"password_reset": False}
    quiet = visitor.post("/api/v1/auth/password/forgot", json={"email": "admin@martin.example"})
    assert quiet.json() == SAME_ANSWER and outbox.sent == []

    with_sender(world)
    made = create(as_admin(client), password=PROVISIONAL)
    client.patch(f"/api/v1/users/{made['id']}", json={"is_active": False})
    outbox.sent.clear()
    gone = visitor.post("/api/v1/auth/password/forgot", json={"email": "paul@martin.example"})
    assert gone.json() == SAME_ANSWER and outbox.sent == []


def test_the_forgotten_password_is_chosen_again_and_every_session_is_closed(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    as_admin(client)
    elsewhere = as_admin(TestClient(main.app))
    visitor = TestClient(main.app)
    visitor.post("/api/v1/auth/password/forgot", json={"email": "admin@martin.example"})

    chosen = visitor.post(
        "/api/v1/auth/password/reset",
        json={"token": link_in(outbox.sent[-1]), "new_password": OWN},
    )

    assert chosen.status_code == 200
    for session in (client, elsewhere):
        # Neither the token in hand nor a new one: every session is closed.
        assert session.get("/api/v1/auth/me").status_code == 401
        assert session.post("/api/v1/auth/refresh").status_code == 401
    old = TestClient(main.app).post(
        "/api/v1/auth/login", json={"email": "admin@martin.example", "password": ADMIN_PASSWORD}
    )
    assert old.status_code == 401
    sign_in(TestClient(main.app), "admin@martin.example", OWN)
    with world() as db:
        kinds = [event.event_type for event in db.scalars(select(models.AuditEvent))]
    assert "password_reset_requested" in kinds and "password_set_from_link" in kinds


def test_requests_for_a_link_are_limited(client: TestClient, world: sessionmaker) -> None:
    visitor = TestClient(main.app)
    answers = [
        visitor.post("/api/v1/auth/password/forgot", json={"email": f"a{n}@martin.example"})
        for n in range(6)
    ]
    assert [answer.status_code for answer in answers] == [200] * 5 + [429]


# --- Reset by an administrator ------------------------------------------------------


def test_an_administrator_sends_a_reset_link_and_the_sessions_of_the_account_close(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    made = create(as_admin(client), password=PROVISIONAL)
    person = sign_in(TestClient(main.app), "paul@martin.example", PROVISIONAL)
    unavailable = client.post(f"/api/v1/users/{made['id']}/password-link")
    assert unavailable.status_code == 409
    assert unavailable.json()["code"] == "password_link_unavailable"
    with_sender(world)

    sent = client.post(f"/api/v1/users/{made['id']}/password-link")

    assert sent.json() == {"purpose": "reset", "valid_hours": 1}
    assert person.get("/api/v1/auth/me").status_code == 401
    assert person.post("/api/v1/auth/refresh").status_code == 401
    # Asked because the password is lost or no longer trusted: it opens nothing any more.
    old = TestClient(main.app).post(
        "/api/v1/auth/login", json={"email": "paul@martin.example", "password": PROVISIONAL}
    )
    assert old.status_code == 401
    listed = client.get("/api/v1/users").json()["items"]
    assert not any(item["invitation_pending"] for item in listed)
    chosen = TestClient(main.app).post(
        "/api/v1/auth/password/reset",
        json={"token": link_in(outbox.sent[-1]), "new_password": OWN},
    )
    assert chosen.status_code == 200
    sign_in(TestClient(main.app), "paul@martin.example", OWN)
    with world() as db:
        events = {event.event_type: event for event in db.scalars(select(models.AuditEvent))}
    assert events["password_link_sent"].new_value == {"purpose": "reset"}
    assert link_in(outbox.sent[-1]) not in str(
        [(event.new_value, event.message) for event in events.values()]
    )


def test_a_reset_link_stays_within_the_organization_and_below_ones_own_rights(
    client: TestClient, world: sessionmaker, outbox: Outbox
) -> None:
    with_sender(world)
    with world() as db:
        other = models.Organization(name="Autre", slug="autre")
        db.add(other)
        db.flush()
        stranger = models.User(
            organization_id=other.id,
            email="x@autre.example",
            full_name="X",
            password_hash="x",
            role="admin",
        )
        db.add(stranger)
        db.commit()
        stranger_id = stranger.id
    as_admin(client)
    # A reviewer who manages accounts cannot take over an administrator's.
    with world() as db:
        organization = db.scalars(
            select(models.Organization).where(models.Organization.slug == "martin")
        ).one()
        db.add(
            models.Role(
                organization_id=organization.id,
                key="r_accounts",
                name="Comptes",
                permissions=["users.manage"],
            )
        )
        db.add(
            models.User(
                organization_id=organization.id,
                email="comptes@martin.example",
                full_name="Comptes",
                password_hash=hash_password(ADMIN_PASSWORD),
                role="r_accounts",
            )
        )
        db.commit()
    # One's own password is changed where the current one is asked for.
    mine = client.post(f"/api/v1/users/{client.get('/api/v1/auth/me').json()['id']}/password-link")
    assert (mine.status_code, mine.json()["code"]) == (400, "own_password_elsewhere")
    lower = sign_in(TestClient(main.app), "comptes@martin.example", ADMIN_PASSWORD)
    admin_id = client.get("/api/v1/auth/me").json()["id"]
    above = lower.post(f"/api/v1/users/{admin_id}/password-link")
    assert (above.status_code, above.json()["code"]) == (403, "permission_beyond_own")
    # As everywhere: what belongs to another organization is refused, never served.
    assert client.post(f"/api/v1/users/{stranger_id}/password-link").status_code == 403
    assert outbox.sent == []
    assert passwords.HOURS == {"invitation": 72, "reset": 1}
