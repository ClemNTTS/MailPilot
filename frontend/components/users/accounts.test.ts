import { describe, expect, it } from "vitest";

import { type Account, filterAccounts } from "./accounts";

const account = (
  full_name: string,
  email: string,
  role: string,
  is_active = true,
): Account => ({
  id: email,
  full_name,
  email,
  role,
  role_name: role,
  is_active,
});

const ACCOUNTS = [
  account("Léa Martin", "lea.martin@cabinet.example", "admin"),
  account("Noël Dupré", "n.dupre@cabinet.example", "operator"),
  account("Camille Bernard", "camille@autre.example", "operator", false),
  account("Zoé Öztürk", "zoe@cabinet.example", "viewer"),
];
const names = (found: Account[]) => found.map((item) => item.full_name);
const all = { query: "", role: "", state: "all" } as const;

describe("filtering the accounts", () => {
  it("keeps everyone when nothing is asked", () => {
    expect(filterAccounts(ACCOUNTS, all)).toEqual(ACCOUNTS);
  });

  it("finds by name, whatever the case and the accents typed", () => {
    expect(names(filterAccounts(ACCOUNTS, { ...all, query: "lea" }))).toEqual([
      "Léa Martin",
    ]);
    expect(names(filterAccounts(ACCOUNTS, { ...all, query: "DUPRE" }))).toEqual(
      ["Noël Dupré"],
    );
    expect(
      names(filterAccounts(ACCOUNTS, { ...all, query: "ozturk" })),
    ).toEqual(["Zoé Öztürk"]);
  });

  it("finds by address, and by several words in any order", () => {
    expect(
      names(filterAccounts(ACCOUNTS, { ...all, query: "autre.example" })),
    ).toEqual(["Camille Bernard"]);
    expect(
      names(filterAccounts(ACCOUNTS, { ...all, query: "  martin  léa " })),
    ).toEqual(["Léa Martin"]);
    expect(filterAccounts(ACCOUNTS, { ...all, query: "martin dupré" })).toEqual(
      [],
    );
  });

  it("filters by role and by state, together with the search", () => {
    expect(
      names(filterAccounts(ACCOUNTS, { ...all, role: "operator" })),
    ).toEqual(["Noël Dupré", "Camille Bernard"]);
    expect(
      names(filterAccounts(ACCOUNTS, { ...all, state: "disabled" })),
    ).toEqual(["Camille Bernard"]);
    expect(
      names(
        filterAccounts(ACCOUNTS, {
          query: "cabinet",
          role: "operator",
          state: "active",
        }),
      ),
    ).toEqual(["Noël Dupré"]);
    expect(
      filterAccounts(ACCOUNTS, { query: "léa", role: "viewer", state: "all" }),
    ).toEqual([]);
  });
});
