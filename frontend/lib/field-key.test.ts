import { describe, expect, it } from "vitest";

import { fieldKey } from "./field-key";

describe("fieldKey", () => {
  it("turns a label into an identifier the server accepts", () => {
    for (const label of [
      "Raison sociale",
      "N° de TVA intracommunautaire",
      "  Date d’échéance ! ",
      "2e contact",
    ])
      expect(fieldKey(label)).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(fieldKey("Raison sociale")).toBe("raison_sociale");
    expect(fieldKey("Numéro d’immatriculation")).toBe(
      "numero_d_immatriculation",
    );
    expect(fieldKey("2e contact")).toBe("champ_2e_contact");
  });

  it("stays empty without letters and avoids a key already used", () => {
    expect(fieldKey(" !? ")).toBe("");
    expect(fieldKey("IBAN", ["iban", "iban_2"])).toBe("iban_3");
  });
});
