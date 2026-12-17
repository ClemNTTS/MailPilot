import { describe, expect, it } from "vitest";

import { containsExcerpt, highlightExcerpt } from "./highlight";

describe("highlightExcerpt", () => {
  it("marks the excerpt and keeps the surrounding text", () => {
    expect(highlightExcerpt("IBAN : FR76 3000 fin", "FR76 3000")).toEqual([
      { text: "IBAN : ", match: false },
      { text: "FR76 3000", match: true },
      { text: " fin", match: false },
    ]);
  });

  it("tolerates case and line breaks inside the excerpt", () => {
    const segments = highlightExcerpt(
      "Titulaire :\nACME\n  SARL.",
      "acme sarl",
    );
    expect(segments.find((segment) => segment.match)?.text).toBe(
      "ACME\n  SARL",
    );
  });

  it("treats regex characters in the excerpt literally", () => {
    expect(containsExcerpt("Montant (TTC) : 1 200 €", "(TTC)")).toBe(true);
    expect(containsExcerpt("abc", "a.c")).toBe(false);
  });

  it("returns the text untouched when there is nothing to find", () => {
    expect(highlightExcerpt("texte", undefined)).toEqual([
      { text: "texte", match: false },
    ]);
    expect(containsExcerpt("texte", "absent")).toBe(false);
  });
});
