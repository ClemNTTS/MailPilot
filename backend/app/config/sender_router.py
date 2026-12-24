"""The sending account of the application, in the settings."""

import re
from typing import Annotated, Literal, NoReturn

from fastapi import APIRouter, Depends
from pydantic import AfterValidator, BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from .. import models, sender
from ..api.dependencies import error, require
from ..database import get_db, utcnow
from ..schemas import SmtpSecurity
from ..security import cipher
from ..services import audit
from .router import get_or_create_settings

router = APIRouter(prefix="/api/v1/settings/sender", tags=["settings"])

HOST = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9.\-]{0,251}[A-Za-z0-9])?$")
# One name, one "@", one domain, on one line and without a space. Looser than the usual
# check on purpose: an in-house server may well write from a ".local" address.
ADDRESS = re.compile(r"^[^\s@<>,;:\"()\[\]\\]+@[A-Za-z0-9]([A-Za-z0-9.\-]*[A-Za-z0-9])?$")


def an_address(value: str) -> str:
    value = value.strip()
    if len(value) > 320 or not ADDRESS.fullmatch(value):
        raise ValueError("Adresse e-mail invalide")
    return value


Address = Annotated[str, AfterValidator(an_address)]


class SenderIn(BaseModel):
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)
    security: SmtpSecurity = "auto"
    username: str = Field(default="", max_length=320)
    # Left out or empty: the password already stored is kept.
    password: str | None = Field(default=None, max_length=1000)
    from_address: Address
    from_name: str = Field(default="", max_length=120)

    @field_validator("host")
    @classmethod
    def a_server_name(cls, value: str) -> str:
        value = value.strip()
        if not HOST.fullmatch(value):
            raise ValueError("Nom de serveur invalide")
        return value

    @field_validator("username", "from_name")
    @classmethod
    def on_one_line(cls, value: str) -> str:
        # A line break in a header would let a second header in.
        if any(ord(character) < 32 or ord(character) == 127 for character in value):
            raise ValueError("Caractère interdit")
        return value.strip()


class SenderOut(BaseModel):
    """What the screens receive. There is no place here for the password."""

    configured: bool
    host: str
    port: int
    security: SmtpSecurity
    username: str
    has_password: bool
    # A trial message left with the account as it is saved.
    verified: bool
    from_address: str
    from_name: str


class SenderTestOut(BaseModel):
    status: Literal["sent"]
    recipient: str


def shown(row: models.OrganizationSettings) -> dict:
    return {
        "configured": bool(row.sender_host and row.sender_from_address),
        "host": row.sender_host or "",
        "port": row.sender_port or 587,
        "security": row.sender_security or "auto",
        "username": row.sender_username or "",
        "has_password": bool(row.sender_password_encrypted),
        "verified": bool(row.sender_verified_at),
        "from_address": row.sender_from_address or "",
        "from_name": row.sender_from_name or "",
    }


def journal(row: models.OrganizationSettings) -> dict:
    """What the journal keeps of the account: where it is, never its password."""
    kept = shown(row)
    return {key: kept[key] for key in ("host", "port", "security", "username", "from_address")}


@router.get("", response_model=SenderOut)
def get_sender(
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    return shown(get_or_create_settings(db, user.organization_id))


@router.put("", response_model=SenderOut)
def save_sender(
    body: SenderIn,
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    refuse_destination(body.host)
    row = get_or_create_settings(db, user.organization_id)
    before = journal(row) if row.sender_host else None
    # A stored password belongs to one identity on one server: it never follows the
    # account to another, where a trial would hand it over.
    moved = (row.sender_host or "").casefold() != body.host.casefold() or (
        row.sender_username or ""
    ) != body.username
    signs_in = body.security != "plain" and bool(body.username)
    if body.password and signs_in:
        try:
            row.sender_password_encrypted = cipher().encrypt(body.password.encode()).decode()
        except RuntimeError:
            error("configuration_error", "FERNET_KEY doit être configurée", 503)
    elif moved or not signs_in:
        row.sender_password_encrypted = None
    row.sender_host = body.host
    row.sender_port = body.port
    row.sender_security = body.security
    row.sender_username = body.username
    row.sender_from_address = str(body.from_address)
    row.sender_from_name = body.from_name
    # Whatever changed, the account as it now stands has not been tried.
    row.sender_verified_at = None
    audit(
        db,
        user.organization_id,
        "sender_updated",
        "organization_settings",
        row.id,
        "Adresse d’envoi de l’application enregistrée",
        user_id=user.id,
        before=before,
        after={
            **journal(row),
            "password_changed": bool(body.password and signs_in),
            "password_forgotten": bool(not body.password and (moved or not signs_in)),
        },
    )
    db.commit()
    return shown(row)


@router.delete("", response_model=SenderOut)
def remove_sender(
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    row = get_or_create_settings(db, user.organization_id)
    if row.sender_host:
        before = journal(row)
        row.sender_host = row.sender_username = row.sender_security = None
        row.sender_from_address = row.sender_from_name = None
        row.sender_port = row.sender_password_encrypted = None
        row.sender_verified_at = None
        audit(
            db,
            user.organization_id,
            "sender_removed",
            "organization_settings",
            row.id,
            "Adresse d’envoi de l’application retirée",
            user_id=user.id,
            before=before,
        )
        db.commit()
    return shown(row)


def refuse_destination(host: str) -> None:
    try:
        sender.check_destination(host)
    except sender.DestinationRefused:
        error(
            "sender_host_refused",
            "Ce serveur n’est pas une destination d’envoi autorisée.",
            422,
        )


def refuse_trial(kind: str) -> NoReturn:
    """One code per reason, each with its fixed sentence: the screens word them all."""
    if kind == "authentication":
        error(
            "sender_authentication_refused",
            "Identifiant ou mot de passe refusé par le serveur d’envoi.",
            502,
        )
    if kind == "recipient":
        error(
            "sender_recipient_refused",
            "Le serveur d’envoi refuse l’adresse du destinataire.",
            502,
        )
    if kind == "sender":
        error("sender_address_refused", "Le serveur d’envoi refuse l’adresse d’expédition.", 502)
    if kind == "destination":
        error(
            "sender_host_refused",
            "Ce serveur n’est pas une destination d’envoi autorisée.",
            422,
        )
    if kind == "security":
        error(
            "sender_security_mismatch",
            "La sécurité de la connexion ne correspond pas au port du serveur d’envoi.",
            502,
        )
    if kind == "timeout":
        error(
            "sender_timeout",
            "Le serveur d’envoi ne répond pas : vérifiez son nom, son port et votre réseau.",
            502,
        )
    if kind == "sign_in_unsupported":
        error(
            "sender_sign_in_unsupported",
            "Le serveur d’envoi n’accepte pas cette façon de s’identifier.",
            502,
        )
    error(
        "sender_unreachable",
        "Connexion au serveur d’envoi impossible : vérifiez son nom et son port.",
        502,
    )


@router.post("/test", response_model=SenderTestOut)
def test_sender(
    user: models.User = Depends(require("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    """Send a trial message from the stored account to the account that asks for it.

    To nobody else: the trial proves the account works, it is not a way to write to
    anyone from the organization's address.
    """
    account = sender.sender_of(db, user.organization_id)
    if not account:
        error(
            "sender_not_configured",
            "Enregistrez d’abord l’adresse d’envoi de l’application.",
            409,
        )
    row = get_or_create_settings(db, user.organization_id)
    try:
        sender.send(
            account,
            [user.email],
            "MailPilot — e-mail d’essai",
            "Bonjour,\n\nCet e-mail d’essai confirme que l’adresse d’envoi de MailPilot "
            "fonctionne. Aucune action n’est attendue de votre part.\n",
        )
    except Exception as failure:
        kind = sender.failure_kind(failure)
        row.sender_verified_at = None
        # Journalled too: repeated trials against other machines must leave a trace.
        audit(
            db,
            user.organization_id,
            "sender_test_failed",
            "organization_settings",
            row.id,
            "E-mail d’essai non envoyé depuis l’adresse de l’application",
            user_id=user.id,
            after={"host": account.host, "port": account.port, "reason": kind},
        )
        db.commit()
        refuse_trial(kind)
    row.sender_verified_at = utcnow()
    audit(
        db,
        user.organization_id,
        "sender_tested",
        "organization_settings",
        row.id,
        "E-mail d’essai envoyé depuis l’adresse de l’application",
        user_id=user.id,
        after={"recipient": user.email},
    )
    db.commit()
    return {"status": "sent", "recipient": user.email}
