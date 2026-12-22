"use client";

import { useTranslations } from "use-intl";

import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select-native";

import type { Rules } from "./validation-rules";

// The countries that have a name in `messages/*/caseTypeEditor.json`.
const countries = [
  "FR",
  "BE",
  "CH",
  "LU",
  "DE",
  "ES",
  "IT",
  "PT",
  "NL",
  "GB",
] as const;

function whole(value: string): number | undefined {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

/** The usual checks of a field as plain controls: they write the rules, nobody types JSON. */
export function RuleControls({
  fieldType,
  rules,
  setRules,
}: {
  fieldType: string;
  /** Undefined while the JSON box of the advanced settings cannot be read. */
  rules?: Rules;
  /** Merges the given keys; `undefined` removes one. */
  setRules: (patch: Record<string, unknown>) => void;
}) {
  const t = useTranslations();
  const disabled = !rules;
  const number = (key: string) =>
    typeof rules?.[key] === "number" ? String(rules[key]) : "";

  if (["text", "long_text", "address"].includes(fieldType)) {
    return (
      <FieldGroup className="gap-3 sm:flex-row">
        <Field>
          <FieldLabel htmlFor="rule-min-length">
            {t("caseTypeEditor.controls.minLength")}
          </FieldLabel>
          <Input
            id="rule-min-length"
            type="number"
            min={0}
            placeholder={t("common.none")}
            disabled={disabled}
            value={number("min_length")}
            onChange={(event) =>
              setRules({ min_length: whole(event.target.value) })
            }
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="rule-max-length">
            {t("caseTypeEditor.controls.maxLength")}
          </FieldLabel>
          <Input
            id="rule-max-length"
            type="number"
            min={0}
            placeholder={t("common.none")}
            disabled={disabled}
            value={number("max_length")}
            onChange={(event) =>
              setRules({ max_length: whole(event.target.value) })
            }
          />
        </Field>
      </FieldGroup>
    );
  }
  if (fieldType === "date" || fieldType === "datetime") {
    const period = rules?.must_be_past
      ? "past"
      : rules?.must_be_future
        ? "future"
        : "any";
    return (
      <FieldGroup className="gap-3 sm:flex-row">
        <Field>
          <FieldLabel htmlFor="rule-period">
            {t("caseTypeEditor.controls.period")}
          </FieldLabel>
          <NativeSelect
            id="rule-period"
            disabled={disabled}
            value={period}
            onChange={(event) =>
              setRules({
                must_be_past: event.target.value === "past" ? true : undefined,
                must_be_future:
                  event.target.value === "future" ? true : undefined,
              })
            }
          >
            <option value="any">
              {t("caseTypeEditor.controls.periodAny")}
            </option>
            <option value="past">
              {t("caseTypeEditor.controls.periodPast")}
            </option>
            <option value="future">
              {t("caseTypeEditor.controls.periodFuture")}
            </option>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="rule-max-age">
            {t("caseTypeEditor.controls.maxAge")}
          </FieldLabel>
          <Input
            id="rule-max-age"
            type="number"
            min={0}
            placeholder={t("caseTypeEditor.controls.maxAgeNone")}
            disabled={disabled}
            value={number("max_age_days")}
            onChange={(event) =>
              setRules({ max_age_days: whole(event.target.value) })
            }
          />
          <FieldDescription className="text-xs">
            {t("caseTypeEditor.controls.maxAgeHelp")}
          </FieldDescription>
        </Field>
      </FieldGroup>
    );
  }
  if (fieldType === "phone") {
    const country = String(rules?.country || "FR").toUpperCase();
    return (
      <Field>
        <FieldLabel htmlFor="rule-country">
          {t("caseTypeEditor.controls.phoneCountry")}
        </FieldLabel>
        <NativeSelect
          id="rule-country"
          disabled={disabled}
          value={country}
          onChange={(event) =>
            setRules({
              country:
                event.target.value === "FR" ? undefined : event.target.value,
            })
          }
        >
          {!countries.some((code) => code === country) && (
            <option value={country}>{country}</option>
          )}
          {countries.map((code) => (
            <option key={code} value={code}>
              {t(`caseTypeEditor.controls.countries.${code}`)}
            </option>
          ))}
        </NativeSelect>
        <FieldDescription className="text-xs">
          {t("caseTypeEditor.controls.phoneCountryHelp")}
        </FieldDescription>
      </Field>
    );
  }
  return null;
}
