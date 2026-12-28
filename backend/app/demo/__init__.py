"""The examples: six fictitious supplier e-mails, their inbox and their fixed rules."""

import socket
import time
import unicodedata
from typing import Any

# The name of the inbox the examples arrive in. It is reserved: the application alone
# creates that inbox, marked ``is_example``. Without an AI engine, the cases that come from
# a marked inbox, and only those, are read by the fixed rules written for these e-mails. A
# name proves nothing: only the mark does.
DEMO_MAILBOX = "Démonstration Mailpit"

# What the examples' inbox is made of. Nothing is fetched (no such IMAP server), and what
# is sent goes to the local mail catcher, never to a real recipient.
EXAMPLE_MAILBOX = {
    "name": DEMO_MAILBOX,
    "provider": "custom",
    "email_address": "fournisseurs@demo.mailpilot.fr",
    "host": "imap.invalid",
    "port": 993,
    "smtp_host": "mailpit",
    "smtp_port": 1025,
    "smtp_security": "plain",
    "username": "demo",
    "use_tls": True,
    "sync_enabled": False,
    "auto_reply_enabled": True,
}


def keep_the_examples_inbox_as_it_is(mailbox: Any) -> None:
    """Refuse what would point the examples' inbox at a real server: its settings, an
    OAuth connection, a collection. Real mail in it would be read by the examples' rules
    and answered automatically."""
    from ..api.dependencies import error

    if mailbox.is_example:
        error(
            "mailbox_example_read_only",
            "La boîte des exemples ne se modifie pas.",
            409,
        )


_seen: tuple[float, bool] | None = None


def answers(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def mail_catcher_reachable() -> bool:
    """Whether the replies of the examples have somewhere to go.

    The mail catcher can be left out of an installation (``MAIL_CATCHER=0``): its name
    then no longer resolves, and the examples are not offered rather than left to fail.
    Asked at most every ten seconds: the dashboard reads it at each visit, and a name
    server that does not answer must not slow each of them.
    """
    global _seen
    now = time.monotonic()
    if _seen is None or now - _seen[0] > 10:
        host, port = str(EXAMPLE_MAILBOX["smtp_host"]), int(str(EXAMPLE_MAILBOX["smtp_port"]))
        _seen = (now, answers(host, port))
    return _seen[1]


def refuse_without_mail_catcher() -> None:
    from ..api.dependencies import error

    if not mail_catcher_reachable():
        error(
            "demo_mail_catcher_absent",
            "Les exemples ne sont pas disponibles : leur boîte de réception n’est pas lancée.",
            409,
        )


def keep_examples_apart(db: Any, case: Any, mailbox: Any) -> Any:
    """The case a message may join: never one from the other side of the examples.

    A reply threads on the sender and the subject, whatever the inbox. Joined to an example
    case, a real message would leave with the examples; joined to a real case, an example
    message would have its rows removed from it.
    """
    from .. import models

    if case is None:
        return None
    origin = db.get(models.Mailbox, case.mailbox_id) if case.mailbox_id else None
    return case if bool(origin and origin.is_example) == bool(mailbox.is_example) else None


def _plain(name: str) -> str:
    folded = unicodedata.normalize("NFKD", name).casefold()
    return " ".join("".join(c for c in folded if not unicodedata.combining(c)).split())


def is_reserved_name(name: str) -> bool:
    """Whether a name reads as the examples' inbox: case, accents and spacing apart."""
    return _plain(name) == _plain(DEMO_MAILBOX)
