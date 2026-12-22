import type { T } from "@/lib/i18n";
import type { PermissionEntry } from "@/lib/permissions";

/** One role of `GET /api/v1/roles`. `key` is what an account carries; `name` is shown. */
export type Role = {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  /** Shipped with the application: neither editable nor deletable. */
  system: boolean;
  /** Number of accounts carrying the role. */
  users: number;
};

export type RolesResponse = {
  items: Role[];
  /** Every permission, in display order, with its French group and label. */
  permissions: PermissionEntry[];
  /** Keys the current user may tick: never more than their own rights. */
  grantable: string[];
};

export const rolesKey = ["roles"] as const;

type Key = Parameters<T>[0];

/** The text of a key when the screens have one, else what the server sent. */
function known(t: T, key: string, fallback: string): string {
  return t.has(key as Key) ? t(key as Key) : fallback;
}

/** The roles shipped with the application: the server names and describes them in French. */
const systemRoles: readonly string[] = [
  "admin",
  "reviewer",
  "operator",
  "viewer",
];

/**
 * The name of a role in the language of the screens. Only the shipped roles are translated:
 * a role of the organization keeps the name people typed, given as `name`.
 */
export function roleName(t: T, key: string, name: string): string {
  return systemRoles.includes(key)
    ? known(t, `roles.system.${key}.name`, name)
    : name;
}

/** The description of a role: translated for a shipped role, as typed for the others. */
export function roleDescription(
  t: T,
  key: string,
  description: string,
): string {
  return systemRoles.includes(key)
    ? known(t, `roles.system.${key}.description`, description)
    : description;
}

/** `cases.view` → `cases_view`: the key of a permission in the `roles` messages. */
export function permissionId(key: string): string {
  return key.replaceAll(".", "_");
}

/** The label of a permission; one the screens do not know yet keeps the server's label. */
export function permissionLabel(t: T, key: string, label: string): string {
  return known(t, `roles.permissions.${permissionId(key)}`, label);
}

/** « À traiter » → `a_traiter`: the key of a group of permissions, from its French name. */
export function groupId(group: string): string {
  return group
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The name of a group of permissions; an unknown group keeps the server's name. */
export function groupLabel(t: T, group: string): string {
  return known(t, `roles.groups.${groupId(group)}`, group);
}
