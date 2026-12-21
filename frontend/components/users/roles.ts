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
