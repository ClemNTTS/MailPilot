import { describe, expect, it } from "vitest";

import { passwordProblem } from "./rules";

const about = { email: "paul@martin.example", name: "Paul-Henri Durand" };

describe("a new password, checked before it is sent", () => {
  it("needs twelve characters", () => {
    expect(passwordProblem("onze-caract", "onze-caract")).toBe("tooShort");
    expect(passwordProblem("douze-caract", "douze-caract")).toBeNull();
  });

  it("is not the person's address or name, however it is written", () => {
    expect(passwordProblem("PAUL@martin.example", "", about)).toBe("obvious");
    expect(passwordProblem("paulhenridurand", "", about)).toBe("obvious");
    expect(passwordProblem("Paul Henri Durand", "", about)).toBe("obvious");
    expect(
      passwordProblem(
        "paul-henri aime le pain",
        "paul-henri aime le pain",
        about,
      ),
    ).toBeNull();
  });

  it("is typed twice the same, and that is said last", () => {
    expect(passwordProblem("une phrase à moi", "une phrase à toi")).toBe(
      "mismatch",
    );
    expect(passwordProblem("court", "autre")).toBe("tooShort");
  });
});
