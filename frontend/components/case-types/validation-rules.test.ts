import { describe, expect, it } from "vitest";

import { frT as t } from "@/lib/translators.fixtures";

import {
  type FieldSuggestion,
  fieldFromSuggestion,
  matchesSearch,
} from "./field-suggestions";
import {
  ignoredRules,
  mergeExample,
  readRules,
  ruleErrors,
  ruleExamples,
} from "./validation-rules";

describe("readRules", () => {
  it("reads an object and treats an empty box as no rule", () => {
    expect(readRules(t, '{"regex": "\\\\d{5}"}').rules).toEqual({
      regex: "\\d{5}",
    });
    expect(readRules(t, "  ").rules).toEqual({});
  });

  it("explains a mistake in French instead of quoting the parser", () => {
    for (const text of [
      "regex: 5",
      "{'regex': 'a'}",
      '{"min_length": 3,}',
      "{min_length: 3}",
      '{"a" "b"}',
      "[1]",
      "12",
    ]) {
      const { rules, error } = readRules(t, text);
      expect(rules).toBeUndefined();
      expect(error).toBeTruthy();
      expect(error).not.toMatch(/JSON|Unexpected|token|position/i);
    }
    expect(readRules(t, '{"min_length": 3,}').error).toContain(
      "virgule en trop",
    );
    expect(readRules(t, "{'regex': 'a'}").error).toContain("guillemets droits");
  });
});

describe("rule examples", () => {
  it("only documents keys the server reads for that type", () => {
    for (const type of ["text", "date", "phone", "iban", "enum", "integer"]) {
      for (const item of ruleExamples(t, type, [
        { key: "siret", label: "SIRET" },
      ])) {
        expect(ignoredRules(item.example, type)).toEqual([]);
        expect(ruleErrors(t, item.example, ["siret"])).toEqual([]);
      }
    }
    expect(ruleExamples(t, "integer").map((item) => item.id)).toEqual([
      "cross-check",
      "on-failure",
    ]);
  });

  it("does not offer a comparison before another field exists", () => {
    const [check] = ruleExamples(t, "boolean");
    expect(check.unavailable).toBeTruthy();
  });

  it("adds a comparison without losing the previous ones", () => {
    const first = { with: "siret", operator: "equals" };
    const second = { with: "iban", operator: "contains" };
    const merged = mergeExample(
      { regex: "a", cross_checks: [first] },
      { cross_checks: [first, second] },
    );
    expect(merged).toEqual({ regex: "a", cross_checks: [first, second] });
  });
});

describe("rule warnings", () => {
  it("flags keys that would be stored and never applied", () => {
    expect(ignoredRules({ min: 1, max: 9 }, "integer")).toEqual(["min", "max"]);
    expect(ignoredRules({ must_be_past: true }, "text")).toEqual([
      "must_be_past",
    ]);
    expect(ignoredRules({ regex: "a", on_failure: "blocked" }, "text")).toEqual(
      [],
    );
  });

  it("names what the server would refuse", () => {
    expect(ruleErrors(t, { regex: "(" })).toHaveLength(1);
    expect(ruleErrors(t, { allowed_values: "A" })).toHaveLength(1);
    expect(ruleErrors(t, { on_failure: "stop" })).toHaveLength(1);
    expect(
      ruleErrors(t, { cross_checks: [{ with: "ghost", operator: "like" }] }, [
        "siret",
      ]),
    ).toHaveLength(2);
  });
});

describe("reusing a field", () => {
  const suggestion: FieldSuggestion = {
    key: "iban",
    label: "IBAN",
    description: "Le compte à créditer.",
    ai_optimized_description: null,
    field_type: "iban",
    required: true,
    validation_rules: {
      on_failure: "blocked",
      cross_checks: [
        { with: "country", operator: "country_matches_iban" },
        { with: "ghost", operator: "equals" },
      ],
    },
    accepted_sources: ["attachment"],
    allowed_document_types: ["bank_details"],
    origins: [],
    from_template_only: false,
    already_added: false,
  };

  it("copies the definition and leaves comparisons with missing fields behind", () => {
    const { field, droppedChecks } = fieldFromSuggestion(suggestion, [
      "country",
      "siret",
    ]);
    expect(droppedChecks).toBe(1);
    expect(field).toMatchObject({
      key: "iban",
      label: "IBAN",
      field_type: "iban",
      required: true,
      description: "Le compte à créditer.",
      accepted_sources: ["attachment"],
      allowed_document_types: ["bank_details"],
      order_index: 2,
      validation_rules: {
        on_failure: "blocked",
        cross_checks: [{ with: "country", operator: "country_matches_iban" }],
      },
    });
  });

  it("searches without accents or capitals, every word required", () => {
    const text = "Référence interne internal_reference Texte Type : Onboarding";
    expect(matchesSearch(text, "reference onboard")).toBe(true);
    expect(matchesSearch(text, "reference sinistre")).toBe(false);
    expect(matchesSearch(text, "")).toBe(true);
  });
});
