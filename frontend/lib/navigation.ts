import {
  Archive,
  BookOpenText,
  Boxes,
  FileStack,
  FlaskConical,
  Gauge,
  History,
  LibraryBig,
  ListTodo,
  type LucideIcon,
  Mail,
  Settings,
  Users,
  Webhook,
} from "lucide-react";

export type Role = "admin" | "operator" | "reviewer" | "viewer";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  /** Other words the command palette matches on. */
  keywords?: string[];
};

export type NavGroup = { label: string; items: NavItem[] };

const everyone: Role[] = ["admin", "operator", "reviewer", "viewer"];
const staff: Role[] = ["admin", "operator", "reviewer"];
const admin: Role[] = ["admin"];

export const navigation: NavGroup[] = [
  {
    label: "Pilotage",
    items: [
      {
        href: "/dashboard",
        label: "Tableau de bord",
        icon: Gauge,
        roles: everyone,
      },
      { href: "/cases", label: "Dossiers", icon: FileStack, roles: everyone },
      {
        href: "/work",
        label: "À traiter",
        icon: ListTodo,
        roles: staff,
        // Former names of the two screens merged here: the search still finds them.
        keywords: ["À valider", "Incidents", "Décisions", "Problèmes"],
      },
    ],
  },
  {
    label: "Configuration",
    items: [
      {
        href: "/case-types",
        label: "Types de dossier",
        icon: Boxes,
        roles: everyone,
      },
      {
        href: "/catalog",
        label: "Catalogue",
        icon: LibraryBig,
        roles: everyone,
      },
      { href: "/mailboxes", label: "Boîtes e-mail", icon: Mail, roles: admin },
      {
        href: "/procedures",
        label: "Procédures",
        icon: BookOpenText,
        roles: everyone,
      },
      {
        href: "/templates",
        label: "Templates",
        icon: Archive,
        roles: everyone,
      },
      { href: "/sandbox", label: "Sandbox", icon: FlaskConical, roles: staff },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/users", label: "Utilisateurs", icon: Users, roles: admin },
      {
        href: "/integrations",
        label: "Connecteurs",
        icon: Webhook,
        roles: admin,
      },
      {
        href: "/audit",
        label: "Journal d’activité",
        icon: History,
        roles: admin,
      },
      { href: "/settings", label: "Paramètres", icon: Settings, roles: admin },
    ],
  },
];

export const roleLabels: Record<Role, string> = {
  admin: "Administrateur",
  operator: "Opérateur",
  reviewer: "Relecteur",
  viewer: "Lecture seule",
};

export function visibleNavigation(role: Role | undefined): NavGroup[] {
  if (!role) return [];
  return navigation
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles.includes(role)),
    }))
    .filter((group) => group.items.length > 0);
}

export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Breadcrumb trail for a pathname: the section, then "Détail" for a nested page. */
export function breadcrumbFor(
  pathname: string,
): Array<{ label: string; href?: string }> {
  const item = navigation
    .flatMap((group) => group.items)
    .find((entry) => isActivePath(pathname, entry.href));
  if (!item) return [];
  if (pathname === item.href) return [{ label: item.label }];
  return [{ label: item.label, href: item.href }, { label: "Détail" }];
}
