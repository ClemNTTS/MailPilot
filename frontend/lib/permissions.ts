/** Every permission the server knows, in the order of its catalogue. */
export const permissionKeys = [
  "dashboard.view",
  "cases.view",
  "cases.download",
  "cases.export",
  "cases.edit",
  "cases.contact",
  "cases.reprocess",
  "documents.generate",
  "emails.import",
  "views.share",
  "work.view",
  "decisions.decide",
  "decisions.assign",
  "decisions.see_all",
  "decisions.override",
  "incidents.handle",
  "incidents.see_technical",
  "incidents.override",
  "case_types.view",
  "case_types.manage",
  "templates.view",
  "templates.manage",
  "procedures.view",
  "procedures.manage",
  "procedures.delete",
  "sandbox.view",
  "sandbox.run",
  "mailboxes.manage",
  "integrations.manage",
  "users.manage",
  "api_keys.manage",
  "audit.view",
  "settings.manage",
  "system.update",
] as const;

export type Permission = (typeof permissionKeys)[number];

/** Answers « may the signed-in account do this? ». */
export type Can = (permission: Permission) => boolean;

/** Nothing is allowed while the list is unknown (session still loading). */
export function hasPermission(
  permissions: readonly string[] | null | undefined,
  permission: Permission,
): boolean {
  return permissions?.includes(permission) ?? false;
}

/** A `Can` over a list of permissions, as `GET /api/v1/auth/me` returns it. */
export function canFrom(
  permissions: readonly string[] | null | undefined,
): Can {
  const granted = new Set(permissions ?? []);
  return (permission) => granted.has(permission);
}

export function canAny(can: Can, permissions: readonly Permission[]): boolean {
  return permissions.some((permission) => can(permission));
}

export function canAll(can: Can, permissions: readonly Permission[]): boolean {
  return permissions.every((permission) => can(permission));
}

export type PermissionEntry = { key: string; group: string; label: string };

/** The catalogue of `GET /api/v1/roles` cut into its groups, order kept. */
export function groupPermissions<T extends PermissionEntry>(
  catalogue: readonly T[],
): Array<{ group: string; items: T[] }> {
  const groups: Array<{ group: string; items: T[] }> = [];
  for (const entry of catalogue) {
    const current = groups.find((item) => item.group === entry.group);
    if (current) current.items.push(entry);
    else groups.push({ group: entry.group, items: [entry] });
  }
  return groups;
}

/**
 * State of a « Tout cocher » box: only the permissions the user may hand out count, the
 * others cannot be ticked.
 */
export function groupState(
  keys: readonly string[],
  selected: ReadonlySet<string>,
  grantable: ReadonlySet<string>,
): boolean | "indeterminate" {
  const open = keys.filter((key) => grantable.has(key));
  const ticked = open.filter((key) => selected.has(key)).length;
  if (open.length > 0 && ticked === open.length) return true;
  return ticked > 0 ? "indeterminate" : false;
}

/** Ticks or unticks a whole group, leaving alone what the user may not hand out. */
export function toggleGroup(
  keys: readonly string[],
  selected: ReadonlySet<string>,
  grantable: ReadonlySet<string>,
  checked: boolean,
): Set<string> {
  const next = new Set(selected);
  for (const key of keys) {
    if (!grantable.has(key)) continue;
    if (checked) next.add(key);
    else next.delete(key);
  }
  return next;
}

/**
 * True when a role holds nothing the user lacks. The server refuses to hand out, edit or
 * take away a role placed above the caller.
 */
export function withinReach(
  permissions: readonly string[],
  grantable: ReadonlySet<string>,
): boolean {
  return permissions.every((key) => grantable.has(key));
}
