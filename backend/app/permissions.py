"""What an account may do.

A role is a named set of permissions. The four roles shipped with the application are
written here and cannot be changed; an organization adds its own beside them.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from . import models

# key -> (group, label). The order is the one the role editor shows.
PERMISSIONS: dict[str, tuple[str, str]] = {
    "dashboard.view": ("Pilotage", "Voir le tableau de bord"),
    "cases.view": ("Dossiers", "Voir les dossiers et leur contenu"),
    "cases.download": ("Dossiers", "Télécharger les pièces jointes et les documents"),
    "cases.export": ("Dossiers", "Exporter les dossiers"),
    "cases.edit": ("Dossiers", "Corriger les valeurs d’un dossier"),
    "cases.contact": ("Dossiers", "Écrire au correspondant et créer un lien sécurisé"),
    "cases.reprocess": ("Dossiers", "Relancer l’analyse d’un dossier"),
    "documents.generate": ("Dossiers", "Générer un document"),
    "emails.import": ("Dossiers", "Importer un e-mail à la main"),
    "views.share": ("Dossiers", "Partager une vue enregistrée et retirer celles des autres"),
    "work.view": ("À traiter", "Voir les décisions et les incidents à traiter"),
    "decisions.decide": ("À traiter", "Prendre en charge une décision, approuver ou refuser"),
    "decisions.assign": ("À traiter", "Affecter et prioriser les décisions"),
    "decisions.see_all": ("À traiter", "Voir les décisions affectées à d’autres"),
    "decisions.override": ("À traiter", "Décider à la place d’un collègue qui tient la décision"),
    "incidents.handle": ("À traiter", "Traiter les incidents"),
    "incidents.see_technical": ("À traiter", "Voir les incidents techniques sans dossier"),
    "incidents.override": ("À traiter", "Reprendre un incident verrouillé par un autre"),
    "case_types.view": ("Configuration", "Consulter les types de dossier et le catalogue"),
    "case_types.manage": ("Configuration", "Créer et modifier les types de dossier"),
    "templates.view": ("Configuration", "Consulter les modèles de document"),
    "templates.manage": ("Configuration", "Créer et modifier les modèles de document"),
    "procedures.view": ("Configuration", "Consulter les procédures"),
    "procedures.manage": ("Configuration", "Ajouter et réindexer des procédures"),
    "procedures.delete": ("Configuration", "Supprimer des procédures"),
    "sandbox.view": ("Configuration", "Consulter les essais du bac à sable"),
    "sandbox.run": ("Configuration", "Lancer et supprimer des essais"),
    "mailboxes.manage": ("Administration", "Gérer les boîtes e-mail"),
    "integrations.manage": ("Administration", "Gérer les connecteurs"),
    "users.manage": ("Administration", "Gérer les comptes et les rôles"),
    "api_keys.manage": ("Administration", "Gérer les clés d’API"),
    "audit.view": ("Administration", "Consulter le journal d’activité"),
    "settings.manage": ("Administration", "Modifier les paramètres et le moteur d’IA"),
    "system.update": ("Administration", "Mettre à jour l’application"),
}

_VIEWER = frozenset(
    {"dashboard.view", "cases.view", "case_types.view", "templates.view", "procedures.view"}
)
_STAFF = _VIEWER | {
    "cases.download",
    "cases.export",
    "cases.edit",
    "cases.contact",
    "documents.generate",
    "work.view",
    "incidents.handle",
    "sandbox.view",
    "sandbox.run",
}

# key -> (name, description, permissions). Not stored: nobody can alter or delete them.
SYSTEM_ROLES: dict[str, tuple[str, str, frozenset[str]]] = {
    "admin": (
        "Administrateur",
        "Tous les droits, y compris la configuration et les accès.",
        frozenset(PERMISSIONS),
    ),
    "reviewer": (
        "Relecteur",
        "Prend les décisions sur les dossiers qui lui reviennent.",
        _STAFF | {"decisions.decide"},
    ),
    "operator": (
        "Opérateur",
        "Suit les dossiers, répartit le travail, sans décider.",
        _STAFF
        | {
            "cases.reprocess",
            "emails.import",
            "decisions.assign",
            "decisions.see_all",
            "procedures.manage",
        },
    ),
    "viewer": ("Lecteur", "Consulte les dossiers, sans rien modifier ni télécharger.", _VIEWER),
}

# Roles of the identities behind API keys. Never offered to a person.
API_READ = "api_read"
SERVICE_ROLES: dict[str, frozenset[str]] = {
    API_READ: _VIEWER | {"cases.download", "cases.export"},
}


def role_permissions(db: Session, organization_id: str, role: str) -> frozenset[str]:
    """The permissions a role key grants in one organization; nothing when it is unknown."""
    system = SYSTEM_ROLES.get(role)
    if system:
        return system[2]
    if role in SERVICE_ROLES:
        return SERVICE_ROLES[role]
    stored = db.scalar(
        select(models.Role.permissions).where(
            models.Role.organization_id == organization_id, models.Role.key == role
        )
    )
    return frozenset(stored or ()) & PERMISSIONS.keys()


def permissions_of(user: models.User) -> frozenset[str]:
    """What the account may do, read at each call: a change of role applies at once."""
    system = SYSTEM_ROLES.get(user.role)
    if system:
        return system[2]
    if user.role in SERVICE_ROLES:
        return SERVICE_ROLES[user.role]
    db = object_session(user)
    return role_permissions(db, user.organization_id, user.role) if db else frozenset()


def role_name(user: models.User) -> str:
    system = SYSTEM_ROLES.get(user.role)
    if system:
        return system[0]
    db = object_session(user)
    stored = (
        db.scalar(
            select(models.Role.name).where(
                models.Role.organization_id == user.organization_id,
                models.Role.key == user.role,
            )
        )
        if db
        else None
    )
    return stored or user.role


def can(user: models.User, permission: str) -> bool:
    return permission in permissions_of(user)


def roles_granting(db: Session, organization_id: str, permission: str) -> list[str]:
    """Every role key of the organization that carries the permission."""
    keys = [key for key, (_, _, granted) in SYSTEM_ROLES.items() if permission in granted]
    custom = db.execute(
        select(models.Role.key, models.Role.permissions).where(
            models.Role.organization_id == organization_id
        )
    ).all()
    return keys + [key for key, granted in custom if permission in (granted or ())]
