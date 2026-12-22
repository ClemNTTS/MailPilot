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
  /** Names the entry in the messages: `nav.items.<id>`, and `nav.keywords.<id>` if any. */
  id: NavId;
  icon: LucideIcon;
  /** Permission that opens the page; none means every signed-in account. */
  permission?: Permission;
  /** Whether `nav.keywords.<id>` holds other words the command palette matches on. */
  keywords?: boolean;
};

export type NavId =
  | "dashboard"
  | "cases"
  | "work"
  | "caseTypes"
  | "catalog"
  | "mailboxes"
  | "procedures"
  | "templates"
  | "sandbox"
  | "users"
  | "integrations"
  | "audit"
  | "settings";

/** `id` names the group in the messages: `nav.groups.<id>`. */
export type NavGroup = {
  id: "steering" | "configuration" | "administration";
  items: NavItem[];
};

export const navigation: NavGroup[] = [
  {
    id: "steering",
    items: [
      {
        href: "/dashboard",
        id: "dashboard",
        icon: Gauge,
        permission: "dashboard.view",
      },
      {
        href: "/cases",
        id: "cases",
        icon: FileStack,
        permission: "cases.view",
      },
      {
        href: "/work",
        id: "work",
        icon: ListTodo,
        permission: "work.view",
        // Former names of the two screens merged here: the search still finds them.
        keywords: true,
      },
    ],
  },
  {
    id: "configuration",
    items: [
      {
        href: "/case-types",
        id: "caseTypes",
        icon: Boxes,
        permission: "case_types.view",
      },
      {
        href: "/catalog",
        id: "catalog",
        icon: LibraryBig,
        permission: "case_types.view",
      },
      {
        href: "/mailboxes",
        id: "mailboxes",
        icon: Mail,
        permission: "mailboxes.manage",
      },
      {
        href: "/procedures",
        id: "procedures",
        icon: BookOpenText,
        permission: "procedures.view",
      },
      {
        href: "/templates",
        id: "templates",
        icon: Archive,
        permission: "templates.view",
      },
      {
        href: "/sandbox",
        id: "sandbox",
        icon: FlaskConical,
        permission: "sandbox.view",
      },
    ],
  },
  {
    id: "administration",
    items: [
      {
        href: "/users",
        id: "users",
        icon: Users,
        permission: "users.manage",
      },
      {
        href: "/integrations",
        id: "integrations",
        icon: Webhook,
        permission: "integrations.manage",
      },
      {
        href: "/audit",
        id: "audit",
        icon: History,
        permission: "audit.view",
      },
      {
        // Open to all: everyone changes their own password there. Each card of the page
        // asks for its own permission.
        href: "/settings",
        id: "settings",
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

/** Breadcrumb trail for a pathname: the section, then a « detail » step for a nested page. */
export function breadcrumbFor(
  pathname: string,
): Array<{ id: NavId | "detail"; href?: string }> {
  const item = navigation
    .flatMap((group) => group.items)
    .find((entry) => isActivePath(pathname, entry.href));
  if (!item) return [];
  if (pathname === item.href) return [{ id: item.id }];
  return [{ id: item.id, href: item.href }, { id: "detail" }];
}
