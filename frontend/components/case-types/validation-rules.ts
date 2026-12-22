/**
 * The checks the server really applies to a field (backend/app/validators.py,
 * services.validate_case, coherence.holder_threshold). Nothing else is read: a key
 * missing from this file is stored and silently ignored.
 */

import type { T } from "@/lib/i18n";

export type Rules = Record<string, unknown>;

export type RulesReading =
  { rules: Rules; error?: undefined } | { rules?: undefined; error: string };

/** Reads the JSON box; a mistake comes back as a sentence, never as a parser error. */
export function readRules(t: T, text: string): RulesReading {
  const trimmed = text.trim();
  if (!trimmed) return { rules: {} };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: describeJsonMistake(t, trimmed) };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: t("caseTypeEditor.mistakes.notObject") };
  }
  return { rules: value as Rules };
}

function describeJsonMistake(t: T, text: string): string {
  if (!text.startsWith("{") || !text.endsWith("}")) {
    return t("caseTypeEditor.mistakes.braces");
  }
  if (/[“”«»]/.test(text) || /'[^']*'\s*:/.test(text)) {
    return t("caseTypeEditor.mistakes.quotes");
  }
  if (/,\s*[}\]]/.test(text)) {
    return t("caseTypeEditor.mistakes.trailingComma");
  }
  if (/[{,]\s*[A-Za-z_]\w*\s*:/.test(text)) {
    return t("caseTypeEditor.mistakes.unquotedName");
  }
  return t("caseTypeEditor.mistakes.other");
}

const textTypes = ["text", "long_text", "address", "document"];
const dateTypes = ["date", "datetime"];
/** The comparisons the server knows; each is explained in `examples.crossCheck.meaning`. */
export const crossOperators = [
  "equals",
  "not_equals",
  "contains",
  "date_before",
  "date_after",
  "country_matches_iban",
];
const failures = ["warning", "human_review", "blocked"];

/** Which field types read which key. `undefined` means every type. */
const appliesTo: Record<string, string[] | undefined> = {
  on_failure: undefined,
  cross_checks: undefined,
  regex: [...textTypes, "registration_number"],
  min_length: textTypes,
  max_length: textTypes,
  allowed_values: ["enum"],
  must_be_past: dateTypes,
  must_be_future: dateTypes,
  max_age_days: dateTypes,
  country: ["phone", "registration_number"],
  holder_match_threshold: ["iban"],
};

export type RuleExample = {
  /** Unique, also used as the React key. */
  id: string;
  title: string;
  /** One plain sentence: what the check does. */
  meaning: string;
  /** What "Insérer" merges into the box. */
  example: Rules;
  /** Already settable with a plain control above the advanced panel. */
  hasControl?: boolean;
  /** Why the example cannot be inserted as is. */
  unavailable?: string;
};

/** The rules that exist for this kind of information, each with something to copy. */
export function ruleExamples(
  t: T,
  fieldType: string,
  otherFields: Array<{ key: string; label: string }> = [],
): RuleExample[] {
  const items: RuleExample[] = [];
  if (textTypes.includes(fieldType) && fieldType !== "document") {
    items.push(
      {
        id: "regex-reference",
        title: t("caseTypeEditor.examples.regexReference.title"),
        meaning: t("caseTypeEditor.examples.regexReference.meaning"),
        example: { regex: "REF-\\d{4}-\\d{5}" },
      },
      {
        id: "regex-postcode",
        title: t("caseTypeEditor.examples.regexPostcode.title"),
        meaning: t("caseTypeEditor.examples.regexPostcode.meaning"),
        example: { regex: "\\d{5}" },
      },
      {
        id: "regex-invoice",
        title: t("caseTypeEditor.examples.regexInvoice.title"),
        meaning: t("caseTypeEditor.examples.regexInvoice.meaning"),
        example: { regex: "FA\\d{6,8}" },
      },
      {
        id: "length",
        title: t("caseTypeEditor.examples.length.title"),
        meaning: t("caseTypeEditor.examples.length.meaning"),
        example: { min_length: 3, max_length: 80 },
        hasControl: true,
      },
    );
  }
  if (fieldType === "registration_number") {
    items.push({
      id: "regex-registration",
      title: t("caseTypeEditor.examples.regexRegistration.title"),
      meaning: t("caseTypeEditor.examples.regexRegistration.meaning"),
      example: { regex: "BE0\\d{9}", country: "BE" },
    });
  }
  if (fieldType === "enum") {
    items.push({
      id: "allowed-values",
      title: t("caseTypeEditor.examples.allowedValues.title"),
      meaning: t("caseTypeEditor.examples.allowedValues.meaning"),
      example: {
        allowed_values: [
          t("caseTypeEditor.examples.allowedValues.sampleFirst"),
          t("caseTypeEditor.examples.allowedValues.sampleSecond"),
        ],
      },
      hasControl: true,
    });
  }
  if (dateTypes.includes(fieldType)) {
    items.push(
      {
        id: "date-past",
        title: t("caseTypeEditor.examples.datePast.title"),
        meaning: t("caseTypeEditor.examples.datePast.meaning"),
        example: { must_be_past: true, max_age_days: 90 },
        hasControl: true,
      },
      {
        id: "date-future",
        title: t("caseTypeEditor.examples.dateFuture.title"),
        meaning: t("caseTypeEditor.examples.dateFuture.meaning"),
        example: { must_be_future: true },
        hasControl: true,
      },
    );
  }
  if (fieldType === "phone") {
    items.push({
      id: "phone-country",
      title: t("caseTypeEditor.examples.phoneCountry.title"),
      meaning: t("caseTypeEditor.examples.phoneCountry.meaning"),
      example: { country: "BE" },
      hasControl: true,
    });
  }
  if (fieldType === "iban") {
    items.push({
      id: "holder-threshold",
      title: t("caseTypeEditor.examples.holderThreshold.title"),
      meaning: t("caseTypeEditor.examples.holderThreshold.meaning"),
      example: { holder_match_threshold: 0.8 },
    });
  }
  const other = otherFields[0];
  items.push(
    {
      id: "cross-check",
      title: t("caseTypeEditor.examples.crossCheck.title"),
      meaning: other
        ? t("caseTypeEditor.examples.crossCheck.meaning", {
            label: other.label,
          })
        : t("caseTypeEditor.examples.crossCheck.meaningAlone"),
      example: {
        cross_checks: [
          {
            with:
              other?.key ??
              t("caseTypeEditor.examples.crossCheck.placeholderKey"),
            operator: "equals",
            on_failure: "human_review",
          },
        ],
      },
      unavailable: other
        ? undefined
        : t("caseTypeEditor.examples.crossCheck.unavailable"),
    },
    {
      id: "on-failure",
      title: t("caseTypeEditor.examples.onFailure.title"),
      meaning: t("caseTypeEditor.examples.onFailure.meaning"),
      example: { on_failure: "blocked" },
      hasControl: true,
    },
  );
  return items;
}

/** Adds an example to the current rules; comparisons pile up instead of replacing each other. */
export function mergeExample(rules: Rules, example: Rules): Rules {
  const next: Rules = { ...rules, ...example };
  if (Array.isArray(example.cross_checks)) {
    const current = Array.isArray(rules.cross_checks) ? rules.cross_checks : [];
    const known = new Set(current.map((item) => JSON.stringify(item)));
    next.cross_checks = [
      ...current,
      ...example.cross_checks.filter(
        (item) => !known.has(JSON.stringify(item)),
      ),
    ];
  }
  return next;
}

/** What would be refused on save, or published and then block: said before sending. */
export function ruleErrors(t: T, rules: Rules, fieldKeys?: string[]): string[] {
  const errors: string[] = [];
  if ("regex" in rules) {
    try {
      new RegExp(String(rules.regex));
    } catch {
      errors.push(t("caseTypeEditor.errors.regex"));
    }
  }
  if ("allowed_values" in rules && !Array.isArray(rules.allowed_values)) {
    errors.push(t("caseTypeEditor.errors.allowedValues"));
  }
  for (const key of ["min_length", "max_length", "max_age_days"]) {
    if (key in rules && !Number.isInteger(rules[key])) {
      errors.push(t("caseTypeEditor.errors.integer", { key }));
    }
  }
  if ("on_failure" in rules && !failures.includes(String(rules.on_failure))) {
    errors.push(t("caseTypeEditor.errors.onFailure"));
  }
  if ("cross_checks" in rules) {
    const checks = rules.cross_checks;
    if (!Array.isArray(checks)) {
      errors.push(t("caseTypeEditor.errors.crossChecksList"));
    } else {
      for (const check of checks as Array<Record<string, unknown> | null>) {
        if (
          !check ||
          typeof check !== "object" ||
          typeof check.with !== "string"
        ) {
          errors.push(t("caseTypeEditor.errors.crossCheckWith"));
          continue;
        }
        if (fieldKeys && !fieldKeys.includes(check.with)) {
          errors.push(
            t("caseTypeEditor.errors.crossCheckUnknownField", {
              key: check.with,
            }),
          );
        }
        const operator = String(check.operator ?? "equals");
        if (!crossOperators.includes(operator)) {
          errors.push(
            t("caseTypeEditor.errors.crossCheckOperator", { operator }),
          );
        }
        if (!failures.includes(String(check.on_failure ?? "human_review"))) {
          errors.push(t("caseTypeEditor.errors.crossCheckOnFailure"));
        }
      }
    }
  }
  return errors;
}

/** Keys the server stores but never reads for this kind of information. */
export function ignoredRules(rules: Rules, fieldType: string): string[] {
  return Object.keys(rules).filter((key) => {
    if (!(key in appliesTo)) return true;
    const types = appliesTo[key];
    return types !== undefined && !types.includes(fieldType);
  });
}

/** Comparisons that point to a field this type does not have would block its publication. */
export function withoutDanglingChecks(
  rules: Rules,
  fieldKeys: string[],
): { rules: Rules; dropped: number } {
  if (!Array.isArray(rules.cross_checks)) return { rules, dropped: 0 };
  const checks = rules.cross_checks as Array<{ with?: unknown }>;
  const kept = checks.filter(
    (check) =>
      typeof check?.with === "string" && fieldKeys.includes(check.with),
  );
  const next = { ...rules };
  if (kept.length) next.cross_checks = kept;
  else delete next.cross_checks;
  return { rules: next, dropped: checks.length - kept.length };
}
