import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { enT, frT } from "@/lib/translators.fixtures";
import en from "@/messages/en/roles.json";
import fr from "@/messages/fr/roles.json";

import {
  groupId,
  groupLabel,
  permissionId,
  permissionLabel,
  roleDescription,
  roleName,
} from "./roles";

// The server is the source of the permissions and of their French: read as text, not run.
// Tests run from `frontend/`.
const source = readFileSync(
  resolve(process.cwd(), "../backend/app/permissions.py"),
  "utf8",
);
const between = (start: string, end: string) =>
  source.slice(source.indexOf(start), source.indexOf(end));

/** `"cases.view": ("Dossiers", "Voir les dossiers et leur contenu"),` */
const permissions = [
  ...between("PERMISSIONS: dict", "_VIEWER = ").matchAll(
    /^\s*"([a-z_.]+)":\s*\(\s*"([^"]+)",\s*"([^"]+)"\s*\),?\s*$/gm,
  ),
].map(([, key, group, label]) => ({ key, group, label }));

/** `"admin": ("Administrateur", "Tous les droits…", …` over one or several lines. */
const systemRoles = [
  ...between("SYSTEM_ROLES: dict", "SERVICE_ROLES").matchAll(
    /^\s*"([a-z_]+)":\s*\(\s*"([^"]+)",\s*"([^"]+)",/gm,
  ),
].map(([, key, name, description]) => ({ key, name, description }));

const labels = (messages: object) => messages as Record<string, string>;

describe("permissions of the server", () => {
  it("are found in backend/app/permissions.py", () => {
    expect(permissions.length).toBeGreaterThan(30);
    expect(systemRoles.map((role) => role.key)).toEqual([
      "admin",
      "reviewer",
      "operator",
      "viewer",
    ]);
  });

  it.each(permissions)("$key has a French and an English label", ({ key }) => {
    const id = permissionId(key);
    expect(
      labels(fr.permissions)[id],
      `fr roles.permissions.${id}`,
    ).toBeTruthy();
    expect(
      labels(en.permissions)[id],
      `en roles.permissions.${id}`,
    ).toBeTruthy();
  });

  it("have no label left over for a permission that is gone", () => {
    expect(Object.keys(fr.permissions).sort()).toEqual(
      permissions.map(({ key }) => permissionId(key)).sort(),
    );
  });

  it.each(permissions)(
    "$key reads in French as the server says it",
    (entry) => {
      expect(permissionLabel(frT, entry.key, "")).toBe(entry.label);
      expect(groupLabel(frT, entry.group)).toBe(entry.group);
      expect(labels(fr.groups)[groupId(entry.group)]).toBe(entry.group);
      expect(labels(en.groups)[groupId(entry.group)]).toBeTruthy();
    },
  );

  it.each(systemRoles)(
    "the role $key reads in French as the server says it",
    (role) => {
      expect(roleName(frT, role.key, "")).toBe(role.name);
      expect(roleDescription(frT, role.key, "")).toBe(role.description);
      expect(roleName(enT, role.key, "")).toBeTruthy();
      expect(roleDescription(enT, role.key, "")).toBeTruthy();
    },
  );
});

describe("role labels", () => {
  it("translates what the server sends in French", () => {
    expect(permissionLabel(enT, "cases.export", "Exporter les dossiers")).toBe(
      "Export cases",
    );
    expect(groupLabel(enT, "À traiter")).toBe("To do");
    expect(roleName(enT, "reviewer", "Relecteur")).toBe("Reviewer");
  });

  it("keeps what the server sent when the key is unknown", () => {
    expect(permissionLabel(enT, "future.right", "Droit futur")).toBe(
      "Droit futur",
    );
    expect(groupLabel(enT, "Nouveau groupe")).toBe("Nouveau groupe");
    expect(roleName(enT, "api_read", "api_read")).toBe("api_read");
  });

  it("keeps the name people typed for a role of the organization", () => {
    expect(roleName(enT, "comptable", "Comptable")).toBe("Comptable");
    expect(roleDescription(enT, "comptable", "Suit les factures")).toBe(
      "Suit les factures",
    );
  });
});
