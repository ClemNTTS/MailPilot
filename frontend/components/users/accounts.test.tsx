import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, render, screen, within } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it } from "vitest";

import fr from "@/messages/fr";

import { type Account, filterAccounts, roleAbilities } from "./accounts";
import { RoleAbilities } from "./role-abilities";

afterEach(cleanup);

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
  must_change_password: false,
  invitation_pending: false,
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

// The catalogue of permissions as the server writes it: read as text, not run.
const source = readFileSync(
  resolve(process.cwd(), "../backend/app/permissions.py"),
  "utf8",
);
const catalogue = [
  ...source
    .slice(source.indexOf("PERMISSIONS: dict"), source.indexOf("_VIEWER = "))
    .matchAll(/^\s*"([a-z_.]+)":\s*\(\s*"([^"]+)",\s*"([^"]+)"\s*\),?\s*$/gm),
].map(([, key, group, label]) => ({ key, group, label }));

describe("what a role may do", () => {
  it("is read from the permissions of the role, group by group", () => {
    expect(catalogue.length).toBeGreaterThan(30);
    const granted = ["cases.view", "cases.edit", "work.view"];
    const abilities = roleAbilities({ permissions: granted }, catalogue);
    // The groups of the server, in its order, and every permission placed once.
    expect(abilities.map((item) => item.group)).toEqual([
      ...new Set(catalogue.map((item) => item.group)),
    ]);
    expect(
      abilities.flatMap((item) => item.granted.map((entry) => entry.key)),
    ).toEqual(granted);
    expect(
      abilities.reduce(
        (count, item) => count + item.granted.length + item.denied.length,
        0,
      ),
    ).toBe(catalogue.length);
    const administration = abilities.find(
      (item) => item.group === "Administration",
    )!;
    expect(administration.granted).toEqual([]);
  });

  it("is shown with the labels of those permissions, not with a text of its own", () => {
    const role = {
      key: "barista",
      name: "Barista",
      description: "Tient le comptoir.",
      permissions: ["coffee.make", "cases.view"],
    };
    render(
      <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
        <RoleAbilities
          role={role}
          catalogue={[
            ...catalogue,
            // Unknown to the screens: a right added on the server still shows.
            { key: "coffee.make", group: "Comptoir", label: "Faire le café" },
          ]}
        />
      </IntlProvider>,
    );
    expect(screen.getByText("Tient le comptoir.")).toBeInTheDocument();
    expect(
      screen.getByText(`2 droits sur ${catalogue.length + 1}`),
    ).toBeInTheDocument();
    // A line per group says how much of it the role holds.
    const counter = screen.getByRole("group", { name: "Comptoir" });
    expect(counter).toHaveTextContent("Comptoir — tous les droits");
    expect(within(counter).getByText("Faire le café")).toBeInTheDocument();
    const cases = screen.getByRole("group", { name: "Dossiers" });
    expect(cases).toHaveTextContent("Dossiers — 1 sur 9");
    expect(
      within(cases).getByText("Voir les dossiers et leur contenu"),
    ).toBeInTheDocument();
    // What the role may not do is listed too, and said as such to a screen reader.
    expect(
      within(cases).getByText("Exporter les dossiers").parentElement,
    ).toHaveTextContent("Non accordé : Exporter les dossiers");
    expect(
      screen.getByRole("group", { name: "Administration" }),
    ).toHaveTextContent("Administration — aucun droit");
  });
});
