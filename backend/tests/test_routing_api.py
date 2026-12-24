"""Several case types on a mailbox: what may be set, and how a person chooses or corrects."""
# ruff: noqa: F811

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app import models, routing
from app.cases import router as cases_router
from app.mailboxes import router as mailboxes_router
from test_work_queue import (  # noqa: F401
    CSRF,
    Login,
    World,
    factory,
    login,
    lone_case,
    world,
)


class Queued:
    id = "task"


@pytest.fixture
def queue(monkeypatch: pytest.MonkeyPatch, factory: sessionmaker[Session]) -> list[tuple]:
    started: list[tuple] = []

    def delay(case_id: str, execution_id: str) -> Queued:
        with factory() as db:
            case = db.get(models.Case, case_id)
            started.append((case.case_type_id, case.type_choice))
        return Queued()

    monkeypatch.setattr(cases_router.run_pipeline, "delay", delay)
    return started


def kind(db: Session, organization_id: str, name: str) -> str:
    item = models.CaseType(organization_id=organization_id, name=name, is_active=True)
    db.add(item)
    db.flush()
    db.add(
        models.FieldDefinition(
            case_type_id=item.id,
            key="value",
            label=f"Valeur {name}",
            description="",
            field_type="text",
        )
    )
    return item.id


@pytest.fixture
def types(world: World, factory: sessionmaker[Session]) -> dict[str, str]:
    with factory() as db:
        ids = {
            "supplier": kind(db, world.org, "Fournisseur"),
            "invoice": kind(db, world.org, "Facture"),
            "claim": kind(db, world.org, "Sinistre"),
            "theirs": kind(db, world.other_org, "Chez le voisin"),
        }
        db.commit()
        return ids


MAILBOX = {
    "name": "Achats",
    "email_address": "achats@acme.example",
    "provider": "imap",
    "host": "imap.acme.example",
    "username": "achats",
    "password": "un-mot-de-passe",
}


def test_a_mailbox_takes_several_case_types_of_its_own_organization(
    world: World, login: Login, types: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        mailboxes_router,
        "cipher",
        lambda: __import__("types").SimpleNamespace(encrypt=lambda value: b"x"),
    )
    admin = login(world.admin.id)

    def create(**values: object):
        return admin.post("/api/v1/mailboxes", json={**MAILBOX, **values}, headers=CSRF)

    for wrong in (
        {"additional_case_type_ids": [types["invoice"]]},  # no first type
        {"case_type_id": types["supplier"], "additional_case_type_ids": [types["supplier"]]},
        {"case_type_id": types["supplier"], "additional_case_type_ids": [types["theirs"]]},
        {"case_type_id": types["theirs"]},
    ):
        refused = create(**wrong)
        assert refused.status_code == 422, (wrong, refused.text)
        assert refused.json()["code"] == "mailbox_case_types_invalid"

    made = create(case_type_id=types["supplier"], additional_case_type_ids=[types["invoice"]])
    assert made.status_code == 200, made.text
    assert made.json()["additional_case_type_ids"] == [types["invoice"]]
    assert made.json()["routing_threshold"] == 0.7

    changed = admin.patch(
        f"/api/v1/mailboxes/{made.json()['id']}",
        json={"additional_case_type_ids": [types["theirs"]]},
        headers=CSRF,
    )
    assert changed.status_code == 422
    tuned = admin.patch(
        f"/api/v1/mailboxes/{made.json()['id']}", json={"routing_threshold": 0.85}, headers=CSRF
    )
    assert tuned.json()["routing_threshold"] == 0.85
    assert (
        admin.patch(
            f"/api/v1/mailboxes/{made.json()['id']}", json={"routing_threshold": 1.4}, headers=CSRF
        ).status_code
        == 422
    )


def waiting_case(
    factory: sessionmaker[Session], world: World, types: dict[str, str], choice: str | None
) -> str:
    case_id, _ = lone_case(factory, world, reason=routing.REASON)
    with factory() as db:
        mailbox = models.Mailbox(
            organization_id=world.org,
            name="Achats",
            email_address="achats@acme.example",
            host="imap.acme.example",
            username="achats",
            encrypted_password="x",
            case_type_id=types["supplier"],
            additional_case_type_ids=[types["invoice"]],
        )
        db.add(mailbox)
        db.flush()
        case = db.get(models.Case, case_id)
        case.mailbox_id = mailbox.id
        case.case_type_id = types["supplier"]
        case.type_choice = choice
        field = db.scalars(
            select(models.FieldDefinition).where(
                models.FieldDefinition.case_type_id == types["supplier"]
            )
        ).one()
        db.add(
            models.ExtractedFieldValue(
                case_id=case_id,
                field_definition_id=field.id,
                display_value="lu avec le mauvais type",
                source_type="email",
                extraction_method="test",
            )
        )
        db.commit()
    return case_id


@pytest.mark.parametrize("choice", ["to_choose", "ai"])
def test_a_person_chooses_or_corrects_the_case_type(
    world: World,
    login: Login,
    factory: sessionmaker[Session],
    types: dict[str, str],
    queue: list,
    choice: str,
) -> None:
    case_id = waiting_case(factory, world, types, choice)
    reviewer = login(world.reviewer.id)

    offered = reviewer.get(f"/api/v1/cases/{case_id}/case-type-options").json()
    assert [(item["name"], item["current"]) for item in offered] == [
        ("Fournisseur", True),
        ("Facture", False),
    ]

    # Only among the types the mailbox opens, and only by somebody who decides.
    for wrong in (types["claim"], types["theirs"]):
        refused = reviewer.put(
            f"/api/v1/cases/{case_id}/case-type", json={"case_type_id": wrong}, headers=CSRF
        )
        assert (refused.status_code, refused.json()["code"]) == (422, "case_type_not_offered")
    assert (
        login(world.operator.id)
        .put(
            f"/api/v1/cases/{case_id}/case-type",
            json={"case_type_id": types["invoice"]},
            headers=CSRF,
        )
        .status_code
        == 403
    )
    assert queue == []
    if choice == "to_choose":
        # Nothing is decided on a case whose type nobody chose.
        early = login(world.reviewer.id).post(
            f"/api/v1/cases/{case_id}/approve",
            json={"comment": "Tout est en ordre", "notify_sender": False},
            headers=CSRF,
        )
        assert (early.status_code, early.json()["code"]) == (409, "case_type_to_choose")

    done = login(world.reviewer.id).put(
        f"/api/v1/cases/{case_id}/case-type", json={"case_type_id": types["invoice"]}, headers=CSRF
    )
    assert done.status_code == 200, done.text
    # The worker reads the choice already written, and treats the case from the start.
    assert queue == [(types["invoice"], "human")]
    assert "structured_extraction" in done.json()["steps"]
    with factory() as db:
        case = db.get(models.Case, case_id)
        assert (case.case_type_id, case.type_choice) == (types["invoice"], "human")
        # A type a person chose is a request a person vouched for: never « hors sujet ».
        assert case.relevance == "confirmed"
        # What was read with the fields of the other type is gone.
        assert db.scalars(select(models.ExtractedFieldValue)).all() == []
        review = db.scalars(
            select(models.HumanReview).where(
                models.HumanReview.case_id == case_id,
                models.HumanReview.reason == routing.REASON,
            )
        ).one()
        assert (review.status, review.decision) == ("resolved", "withdrawn")
        event = db.scalars(
            select(models.AuditEvent).where(models.AuditEvent.event_type == "case_type_changed")
        ).one()
        assert event.user_id == world.reviewer.id
        assert event.previous_value == {"case_type_id": types["supplier"], "type_choice": choice}
        # A person chose: the AI engine is not asked again.
        assert routing.route(db, case, "…", None) == {}


def test_a_stranger_cannot_choose(
    world: World, login: Login, factory: sessionmaker[Session], types: dict[str, str], queue: list
) -> None:
    case_id = waiting_case(factory, world, types, "to_choose")
    stranger = login(world.stranger.id)
    assert stranger.get(f"/api/v1/cases/{case_id}/case-type-options").status_code in {403, 404}
    assert stranger.put(
        f"/api/v1/cases/{case_id}/case-type", json={"case_type_id": types["theirs"]}, headers=CSRF
    ).status_code in {403, 404}
    assert queue == []
