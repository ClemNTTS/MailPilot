import { describe, expect, it } from "vitest";

import { serverTexts, translated } from "./server-text";

const say = serverTexts({
  "Dossier rejeté": "Case rejected",
  "Rôle « {0} » créé": "Role “{0}” created",
  "Champs obligatoires manquants : {0}": "Required fields missing: {0}",
  "{1} a expiré le {0}": "{1} expired on {0}",
  "Une vérification humaine est nécessaire.": "A person needs to check.",
  "Aucun texte fiable.": "No reliable text.",
  "{0} : {1}": "{0}: {1}",
});

describe("sentences written by the server", () => {
  it("are looked up as they are", () => {
    expect(say("Dossier rejeté")).toBe("Case rejected");
  });

  it("carry over what the server computed", () => {
    expect(say("Rôle « Comptable » créé")).toBe("Role “Comptable” created");
    expect(say("Champs obligatoires manquants : IBAN, Adresse")).toBe(
      "Required fields missing: IBAN, Adresse",
    );
  });

  it("put the computed values back where the other language wants them", () => {
    expect(say("Le secret a expiré le 3 mai")).toBe(
      "Le secret expired on 3 mai",
    );
  });

  it("take several sentences one by one", () => {
    expect(
      say("Aucun texte fiable. Une vérification humaine est nécessaire."),
    ).toBe("No reliable text. A person needs to check.");
  });

  it("leave alone what the server did not write", () => {
    expect(say("Référencement — Pixel Industrie")).toBe(
      "Référencement — Pixel Industrie",
    );
    // A template that is nearly all computed values would match anything.
    expect(say("IBAN : FR76")).toBe("IBAN : FR76");
  });
});

describe("an answer of the server", () => {
  it("is translated only where the server writes its own sentences", () => {
    const answer = {
      title: "Dossier rejeté",
      name: "Dossier rejeté",
      items: [
        {
          message: "Rôle « Manager » créé",
          subject: "Dossier rejeté",
          count: 2,
        },
      ],
      recommended_actions: ["Dossier rejeté"],
    };
    expect(translated(answer, say)).toEqual({
      title: "Case rejected",
      name: "Dossier rejeté",
      items: [
        {
          message: "Role “Manager” created",
          subject: "Dossier rejeté",
          count: 2,
        },
      ],
      recommended_actions: ["Case rejected"],
    });
  });
});
