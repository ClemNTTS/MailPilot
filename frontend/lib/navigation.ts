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

import type { Can, Permission } from "@/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Permission that opens the page; none means every signed-in account. */
  permission?: Permission;
  /** Other words the command palette matches on. */
  keywords?: string[];
};

export type NavGroup = { label: string; items: NavItem[] };

export const navigation: NavGroup[] = [
  {
    label: "Pilotage",
    items: [
      {
        href: "/dashboard",
        label: "Tableau de bord",
        icon: Gauge,
        permission: "dashboard.view",
      },
      {
        href: "/cases",
        label: "Dossiers",
        icon: FileStack,
        permission: "cases.view",
      },
      {
        href: "/work",
        label: "À traiter",
        icon: ListTodo,
        permission: "work.view",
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
        permission: "case_types.view",
      },
      {
        href: "/catalog",
        label: "Catalogue",
        icon: LibraryBig,
        permission: "case_types.view",
      },
      {
        href: "/mailboxes",
        label: "Boîtes e-mail",
        icon: Mail,
        permission: "mailboxes.manage",
      },
      {
        href: "/procedures",
        label: "Procédures",
        icon: BookOpenText,
        permission: "procedures.view",
      },
      {
        href: "/templates",
        label: "Templates",
        icon: Archive,
        permission: "templates.view",
      },
      {
        href: "/sandbox",
        label: "Sandbox",
        icon: FlaskConical,
        permission: "sandbox.view",
      },
    ],
  },
  {
    label: "Administration",
    items: [
      {
        href: "/users",
        label: "Utilisateurs",
        icon: Users,
        permission: "users.manage",
      },
      {
        href: "/integrations",
        label: "Connecteurs",
        icon: Webhook,
        permission: "integrations.manage",
      },
      {
        href: "/audit",
        label: "Journal d’activité",
        icon: History,
        permission: "audit.view",
      },
      {
        // Open to all: everyone changes their own password there. Each card of the page
        // asks for its own permission.
        href: "/settings",
        label: "Paramètres",
        icon: Settings,
      },
    ],
  },
];

export function visibleNavigation(can: Can): NavGroup[] {
  return navigation
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !item.permission || can(item.permission),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/** Permission the page at this address needs; none when the page is open to all. */
export function pagePermission(pathname: string): Permission | undefined {
  return navigation
    .flatMap((group) => group.items)
    .find((item) => isActivePath(pathname, item.href))?.permission;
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
