import { describe, expect, it } from "vitest";

import { preview, replyVariables, segments } from "./template-vars";
import { enT, frT } from "./translators.fixtures";

const variables = replyVariables(frT);

describe("template variables", () => {
  it("splits a message into text and known blocks", () => {
    const parts = segments(
      "Votre dossier {{reference}} a été pris en charge.",
      variables,
    );
    expect(parts.map((item) => item.type)).toEqual([
      "text",
      "variable",
      "text",
    ]);
    expect(parts[1]).toMatchObject({ variable: { key: "reference" } });
  });

  it("keeps an unknown block as plain text", () => {
    expect(
      segments("Bonjour {{prenom}} {{ reference }}", variables),
    ).toMatchObject([
      { type: "text", text: "Bonjour {{prenom}} " },
      { type: "variable", variable: { key: "reference" } },
    ]);
  });

  it("previews the message with example values", () => {
    expect(
      preview("[{{reference}}] Il manque : {{missing_fields}}.", variables),
    ).toBe("[SUP-2026-000042] Il manque : IBAN, extrait Kbis.");
    expect(preview("Bien reçu.{{comment}}", variables)).toBe(
      "Bien reçu. Merci de répondre avant vendredi.",
    );
  });

  it("names the blocks in French, in the order the server lists them", () => {
    expect(variables.map((item) => item.label)).toEqual([
      "N° de dossier",
      "Informations manquantes",
      "Titre du dossier",
      "E-mail du correspondant",
      "Commentaire de l’opérateur",
    ]);
    expect(variables[2].example).toBe("Onboarding fournisseur — ACME SARL");
  });

  it("names and illustrates them in English", () => {
    const english = replyVariables(enT);
    expect(english.map((item) => item.key)).toEqual(
      variables.map((item) => item.key),
    );
    expect(english[0].label).toBe("Case number");
    expect(preview("Received.{{comment}}", english)).toBe(
      "Received. Please reply by Friday.",
    );
  });
});
