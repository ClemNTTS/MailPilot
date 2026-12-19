import { describe, expect, it } from "vitest";

import { preview, segments } from "./template-vars";

describe("template variables", () => {
  it("splits a message into text and known blocks", () => {
    const parts = segments("Votre dossier {{reference}} a été pris en charge.");
    expect(parts.map((item) => item.type)).toEqual([
      "text",
      "variable",
      "text",
    ]);
    expect(parts[1]).toMatchObject({ variable: { key: "reference" } });
  });

  it("keeps an unknown block as plain text", () => {
    expect(segments("Bonjour {{prenom}} {{ reference }}")).toMatchObject([
      { type: "text", text: "Bonjour {{prenom}} " },
      { type: "variable", variable: { key: "reference" } },
    ]);
  });

  it("previews the message with example values", () => {
    expect(preview("[{{reference}}] Il manque : {{missing_fields}}.")).toBe(
      "[SUP-2026-000042] Il manque : IBAN, extrait Kbis.",
    );
  });
});
