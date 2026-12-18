"""Where an outgoing connector may send data.

A connector posts case data to an address typed by an administrator. Without a filter,
that address could be the installation's own database, the cloud metadata service or any
machine of the internal network, and the response body is stored and shown back.
"""

import ipaddress
import socket
from collections.abc import Callable, Iterable
from urllib.parse import urlparse

from ..database import settings

# Services of the installation itself: never a legitimate destination.
INTERNAL_HOSTS = {
    "localhost",
    "postgres",
    "redis",
    "minio",
    "backend",
    "worker",
    "scheduler",
    "frontend",
    "init",
    "ollama",
    "clamav",
    "mailpit",
    "caddy",
    "updater",
}


class DestinationRefused(ValueError):
    """The address is not one a connector may post to."""


def resolve(host: str) -> list[str]:
    try:
        return sorted({str(info[4][0]) for info in socket.getaddrinfo(host, None)})
    except OSError:
        return []


def _refusal(address: str, allow_private: bool) -> str | None:
    ip = ipaddress.ip_address(address.split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_loopback or ip.is_unspecified:
        return "l’adresse désigne le serveur MailPilot lui-même"
    if ip.is_link_local:
        return "l’adresse appartient à la plage des services de métadonnées"
    if ip.is_multicast or ip.is_reserved:
        return "l’adresse n’est pas une destination valide"
    if ip.is_private and not allow_private:
        return (
            "l’adresse appartient à un réseau privé ; l’exploitant peut l’autoriser avec "
            "CONNECTOR_ALLOW_PRIVATE_NETWORKS=true"
        )
    return None


def check_destination(
    url: str,
    resolver: Callable[[str], Iterable[str]] | None = None,
    allow_private: bool | None = None,
) -> None:
    """Raise ``DestinationRefused`` unless ``url`` is an address a connector may reach.

    Called when the connector is saved and again before each delivery, because a name
    can be pointed elsewhere after it was accepted. A name that does not resolve is let
    through: the delivery then fails by itself.
    """
    parsed = urlparse(url)
    host = (parsed.hostname or "").casefold().rstrip(".")
    if parsed.scheme not in {"http", "https"} or not host:
        raise DestinationRefused("L’adresse doit commencer par http:// ou https://.")
    if host in INTERNAL_HOSTS:
        raise DestinationRefused("Adresse refusée : elle désigne un service interne de MailPilot.")
    if allow_private is None:
        allow_private = settings.connector_allow_private_networks
    try:
        addresses: Iterable[str] = [str(ipaddress.ip_address(host))]
    except ValueError:
        addresses = (resolver or resolve)(host)
    for address in addresses:
        reason = _refusal(address, allow_private)
        if reason:
            raise DestinationRefused(f"Adresse refusée : {reason}.")
