"""The address the application writes from.

An SMTP account of its own, set in the settings, apart from the mailboxes it reads: the
invitations, the password links and the notices to administrators leave from it. Without
it, what depends on it is not offered; nothing fails.
"""

import ipaddress
import smtplib
import socket
import ssl
import threading
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from cryptography.fernet import InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .integrations.security import INTERNAL_HOSTS, resolve
from .mail import _smtp_login
from .security import cipher

# The whole of a sending, connection included: a server that answers a byte at a time
# cannot hold a request any longer.
DEADLINE_SECONDS = 30
# Mailpit is the mail server of the examples: the one service of the stack one writes to.
OWN_SERVICES = INTERNAL_HOSTS - {"localhost", "mailpit"}


class DestinationRefused(Exception):
    """The server named is not one the application may send through."""


class TooSlow(Exception):
    """The sending did not end within the deadline."""


def check_destination(host: str) -> None:
    """Refuse the installation's own services and the metadata range.

    A local relay and a server of the private network stay allowed: this is where an
    in-house mail server lives. Called on saving and again before each sending, because a
    name can be pointed elsewhere after it was accepted.
    """
    name = host.casefold().rstrip(".")
    if name in OWN_SERVICES:
        raise DestinationRefused(host)
    for address in resolve(name):
        ip = ipaddress.ip_address(address.split("%")[0])
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            raise DestinationRefused(host)


@dataclass(frozen=True)
class Sender:
    host: str
    port: int
    security: str
    username: str
    password: str
    from_address: str
    from_name: str


def settings_row(db: Session, organization_id: str) -> models.OrganizationSettings | None:
    return db.scalar(
        select(models.OrganizationSettings).where(
            models.OrganizationSettings.organization_id == organization_id
        )
    )


def sender_of(db: Session, organization_id: str) -> Sender | None:
    """The organization's sending account, or nothing when none is set."""
    row = settings_row(db, organization_id)
    if not row or not row.sender_host or not row.sender_from_address:
        return None
    encrypted = row.sender_password_encrypted
    try:
        password = cipher().decrypt(encrypted.encode()).decode() if encrypted else ""
    except (InvalidToken, RuntimeError):
        # The key changed since: the server will refuse the sign-in, and the settings ask
        # for the password again.
        password = ""
    return Sender(
        host=row.sender_host,
        port=row.sender_port or 587,
        security=row.sender_security or "auto",
        username=row.sender_username or "",
        password=password,
        from_address=row.sender_from_address,
        from_name=row.sender_from_name or "",
    )


def is_configured(db: Session, organization_id: str) -> bool:
    row = settings_row(db, organization_id)
    return bool(row and row.sender_host and row.sender_from_address)


def send(account: Sender, recipients: list[str], subject: str, body: str) -> None:
    """One plain-text message from the application's address. Raises what SMTP raises,
    ``DestinationRefused`` for a server it may not reach, ``TooSlow`` past the deadline."""
    check_destination(account.host)
    message = EmailMessage()
    message["From"] = formataddr((account.from_name, account.from_address))
    message["To"] = ", ".join(recipients)
    message["Subject"] = subject
    message["Message-ID"] = make_msgid(domain=account.from_address.split("@")[-1])
    # Written by a program: an absence reply or a ticket robot should not answer it.
    message["Auto-Submitted"] = "auto-generated"
    message.set_content(body)
    failure: list[BaseException] = []

    def deliver() -> None:
        try:
            with _smtp_login(
                account.host, account.port, account.username, account.password, account.security
            ) as client:
                client.send_message(message)
        except BaseException as raised:
            failure.append(raised)

    # Each exchange with the server has its own time limit; this one bounds them all.
    work = threading.Thread(target=deliver, daemon=True)
    work.start()
    work.join(DEADLINE_SECONDS)
    if work.is_alive():
        raise TooSlow(account.host)
    if failure:
        raise failure[0]


def send_application_mail(
    db: Session, organization_id: str, recipients: list[str], subject: str, body: str
) -> bool:
    """Send from the application's address; False, and nothing sent, when there is none."""
    account = sender_of(db, organization_id)
    if not account:
        return False
    send(account, recipients, subject, body)
    return True


def failure_kind(failure: Exception) -> str:
    """Why a message did not leave, as a kind: nothing of what the server said is kept."""
    if isinstance(failure, smtplib.SMTPAuthenticationError):
        return "authentication"
    if isinstance(failure, smtplib.SMTPRecipientsRefused):
        return "recipient"
    if isinstance(failure, smtplib.SMTPSenderRefused):
        return "sender"
    if isinstance(failure, ssl.SSLError):
        return "security"
    if isinstance(failure, DestinationRefused):
        return "destination"
    if isinstance(failure, (socket.timeout, TimeoutError, TooSlow)):
        return "timeout"
    if isinstance(failure, smtplib.SMTPNotSupportedError):
        return "sign_in_unsupported"
    return "unreachable"
