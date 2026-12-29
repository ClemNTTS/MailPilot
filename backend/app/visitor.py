"""Where a request comes from, as far as this installation can know.

The API is never reached directly in a packaged installation: the web front stands in
between, and proxies whatever ``X-Forwarded-For`` the visitor chose to send. So the front
writes the address of the socket it accepted in a header of its own, over anything the
visitor put there (``frontend/peer-address.cjs``), and ``FRONTEND_REPORTS_PEER`` tells the
API that this header can be believed. It goes with the packaged web image: an image
without that file would let the visitor write the header.

Docker Desktop and rootless Docker hide the real address behind their gateway: every
visitor then looks like the machine itself.
"""

import ipaddress
from urllib.parse import urlsplit

from fastapi import Request

from .database import settings

PEER_HEADER = "x-mailpilot-peer"
# What a proxy adds on the way. A browser sends none of them.
PROXY_HEADERS = ("x-forwarded-for", "forwarded", "via", "x-real-ip")
# Names no public resolver answers for.
PRIVATE_NAMES = (".local", ".lan", ".internal", ".home.arpa", ".localhost", ".test")
# Said explicitly: ``ipaddress.is_private`` also holds ranges that route publicly (6to4,
# Teredo) and others that are nobody's network.
PRIVATE_NETWORKS = tuple(
    ipaddress.ip_network(network)
    for network in (
        "127.0.0.0/8",
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "169.254.0.0/16",
        "::1/128",
        "fc00::/7",
        "fe80::/10",
    )
)


def parsed(address: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return None
    return ip.ipv4_mapped or ip if isinstance(ip, ipaddress.IPv6Address) else ip


def on_a_private_network(address: str) -> bool:
    ip = parsed(address)
    return ip is not None and any(ip in network for network in PRIVATE_NETWORKS)


def peer_address(request: Request) -> str:
    """The address of the socket the visitor's request arrived on."""
    if settings.frontend_reports_peer:
        return request.headers.get(PEER_HEADER, "") or "unknown"
    return request.client.host if request.client else "unknown"


def through_a_proxy(request: Request) -> bool:
    return any(request.headers.get(header) for header in PROXY_HEADERS)


def visitor_address(request: Request) -> str:
    """The visitor's address: what the trusted proxy says, else the peer."""
    peer = peer_address(request)
    # The proxy sits on the installation's own network: a visitor who reaches the web
    # front straight from outside does not get to name an address of their choice.
    if settings.trust_forwarded_for and (
        not settings.frontend_reports_peer or on_a_private_network(peer)
    ):
        hop = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if parsed(hop) is not None:
            return hop
    return peer


def local_origin(origin: str) -> bool:
    try:
        host = (urlsplit(origin.strip()).hostname or "").lower().rstrip(".")
    except ValueError:
        return False
    if parsed(host) is not None:
        return on_a_private_network(host)
    if "." in host:
        return host.endswith(PRIVATE_NAMES)
    # A bare name of the local network. A bare number is an address written another way.
    return host[:1].isalpha() and not host.startswith("0x")


def served_locally() -> bool:
    """Whether the address people open MailPilot at stays inside a private network."""
    origins = [origin for origin in settings.frontend_origin.split(",") if origin.strip()]
    return bool(origins) and all(local_origin(origin) for origin in origins)


def allowed_origins() -> set[str]:
    """What the ``Origin`` of a page of MailPilot's own is compared with."""
    return {allowed.strip().rstrip("/") for allowed in settings.frontend_origin.split(",")}


def declared_origins() -> list[str]:
    """The addresses MailPilot is declared to be opened at, to be shown to a person."""
    return sorted(allowed_origins() - {""})


def from_another_page(request: Request) -> bool:
    """Sent by a page that is not one of MailPilot's own, as far as the browser says."""
    origin = request.headers.get("origin") or ""
    return bool(origin) and origin.rstrip("/") not in allowed_origins()


def on_the_owners_network(request: Request) -> bool:
    """Whether the visitor's address is one of the installation's own network."""
    # Behind a proxy the peer is the proxy: only an address it is trusted to give counts.
    if through_a_proxy(request) and not settings.trust_forwarded_for:
        return False
    return on_a_private_network(visitor_address(request))


def only_the_address_is_wrong(request: Request) -> bool:
    """The owner, by every other sign, on a page opened at an address that is not declared.

    Said apart from a plain refusal: this person can do something about it, and a page of
    another site learns nothing it did not know, the declared address being the public one.
    """
    return (
        settings.frontend_reports_peer
        and served_locally()
        and from_another_page(request)
        and on_the_owners_network(request)
    )


def from_the_owners_network(request: Request) -> bool:
    """Whether this visitor can be taken for the person who installed MailPilot.

    Run from the sources there is no web front to report an address: nothing is refused.
    """
    if not settings.frontend_reports_peer:
        return True
    if not served_locally():
        return False
    # A page of another site, open in the owner's browser and pointed at this address.
    if from_another_page(request):
        return False
    return on_the_owners_network(request)
