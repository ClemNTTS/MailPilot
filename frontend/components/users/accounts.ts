import type { components } from "@/lib/api-schema";

export type Account = components["schemas"]["UserOut"];
export type Permission = components["schemas"]["PermissionOut"];

export type AccountFilter = {
  /** Words looked for in the name and the address. */
  query: string;
  /** The key of a role, or nothing for every role. */
  role: string;
  state: "all" | "active" | "disabled";
};

export const noFilter: AccountFilter = { query: "", role: "", state: "all" };

/** « Léa » and « LEA » read alike: lower case, without accents. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** The accounts matching every word typed, the role and the state asked for. */
export function filterAccounts(
  accounts: Account[],
  filter: AccountFilter,
): Account[] {
  const words = plain(filter.query).split(/\s+/).filter(Boolean);
  return accounts.filter((account) => {
    if (filter.role && account.role !== filter.role) return false;
    if (filter.state !== "all") {
      if (account.is_active !== (filter.state === "active")) return false;
    }
    const text = plain(`${account.full_name} ${account.email}`);
    return words.every((word) => text.includes(word));
  });
}

export type Ability = {
  group: string;
  granted: Permission[];
  denied: Permission[];
};

/**
 * What a role may and may not do, group by group, in the order of the catalogue. Read from
 * the permissions the role really carries: nothing here is written by hand for a role.
 */
export function roleAbilities(
  role: { permissions: string[] },
  catalogue: Permission[],
): Ability[] {
  const held = new Set(role.permissions);
  const groups = new Map<string, Ability>();
  for (const permission of catalogue) {
    const ability = groups.get(permission.group) ?? {
      group: permission.group,
      granted: [],
      denied: [],
    };
    (held.has(permission.key) ? ability.granted : ability.denied).push(
      permission,
    );
    groups.set(permission.group, ability);
  }
  return [...groups.values()];
}
