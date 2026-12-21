import { describe, expect, it } from "vitest";

import {
  canAll,
  canAny,
  canFrom,
  groupPermissions,
  groupState,
  hasPermission,
  toggleGroup,
} from "./permissions";
import { shippedRoles } from "./permissions.fixtures";

describe("permissions", () => {
  it("allows nothing while the session is unknown", () => {
    expect(hasPermission(undefined, "cases.view")).toBe(false);
    expect(hasPermission(null, "cases.view")).toBe(false);
    expect(canFrom(undefined)("cases.view")).toBe(false);
  });

  it("answers from the list the server sent", () => {
    const can = canFrom(["cases.view", "cases.export"]);
    expect(can("cases.view")).toBe(true);
    expect(can("cases.edit")).toBe(false);
    expect(hasPermission(["work.view"], "work.view")).toBe(true);
    expect(canAny(can, ["cases.edit", "cases.export"])).toBe(true);
    expect(canAny(can, ["cases.edit"])).toBe(false);
    expect(canAll(can, ["cases.view", "cases.export"])).toBe(true);
    expect(canAll(can, ["cases.view", "cases.edit"])).toBe(false);
  });

  it("keeps the shipped roles apart", () => {
    expect(canFrom(shippedRoles.admin)("system.update")).toBe(true);
    expect(canFrom(shippedRoles.reviewer)("decisions.decide")).toBe(true);
    expect(canFrom(shippedRoles.operator)("decisions.decide")).toBe(false);
    expect(canFrom(shippedRoles.operator)("decisions.assign")).toBe(true);
    expect(canFrom(shippedRoles.viewer)("work.view")).toBe(false);
  });
});

describe("role editor helpers", () => {
  const catalogue = [
    { key: "cases.view", group: "Dossiers", label: "Voir" },
    { key: "work.view", group: "À traiter", label: "Voir les décisions" },
    { key: "cases.edit", group: "Dossiers", label: "Corriger" },
  ];

  it("groups the catalogue without reordering it", () => {
    expect(
      groupPermissions(catalogue).map((item) => [
        item.group,
        item.items.map((entry) => entry.key),
      ]),
    ).toEqual([
      ["Dossiers", ["cases.view", "cases.edit"]],
      ["À traiter", ["work.view"]],
    ]);
  });

  it("counts only what the user may hand out for « Tout cocher »", () => {
    const keys = ["cases.view", "cases.edit"];
    const grantable = new Set(["cases.view"]);
    expect(groupState(keys, new Set(), grantable)).toBe(false);
    expect(groupState(keys, new Set(["cases.view"]), grantable)).toBe(true);
    expect(groupState(keys, new Set(["cases.view"]), new Set(keys))).toBe(
      "indeterminate",
    );
    expect(groupState(keys, new Set(keys), new Set())).toBe(false);
  });

  it("ticks a group without touching what is out of reach", () => {
    const keys = ["cases.view", "cases.edit"];
    const grantable = new Set(["cases.view"]);
    expect([...toggleGroup(keys, new Set(), grantable, true)]).toEqual([
      "cases.view",
    ]);
    // A right already in the role stays, even if the user could not grant it.
    expect(
      [...toggleGroup(keys, new Set(keys), grantable, false)].sort(),
    ).toEqual(["cases.edit"]);
  });
});
