import type { components } from "@/lib/api-schema";
import type { T } from "@/lib/i18n";

import { withoutDanglingChecks } from "./validation-rules";

export type FieldSuggestionOrigin =
  components["schemas"]["FieldSuggestionOrigin"];

/** One field this case type could reuse (GET /case-types/{id}/field-suggestions). */
export type FieldSuggestion = components["schemas"]["FieldSuggestion"];

// The types that have a text in `messages/*/caseTypeEditor.json`.
const fieldTypes = [
  "text",
  "long_text",
  "integer",
  "decimal",
  "boolean",
  "date",
  "datetime",
  "email",
  "phone",
  "iban",
  "registration_number",
  "address",
  "enum",
  "document",
  "json",
] as const;

/** The name of a kind of field; an unknown one is shown as it came. */
export function fieldTypeLabel(t: T, type: string): string {
  const known = fieldTypes.find((item) => item === type);
  return known ? t(`caseTypeEditor.fieldTypes.${known}`) : type;
}

/** "Type : Onboarding fournisseur", "Template : Fiche fournisseur (brouillon)". */
export function originLabel(t: T, origin: FieldSuggestionOrigin): string {
  const values = {
    name: origin.name,
    draft: String(origin.status === "draft"),
  };
  return origin.kind === "template"
    ? t("caseTypeEditor.origin.template", values)
    : t("caseTypeEditor.origin.caseType", values);
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Every typed word must appear, accents and capitals aside: "reference fourn" finds it. */
export function matchesSearch(haystack: string, search: string): boolean {
  const text = plain(haystack);
  return plain(search)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/** What the picker searches in: the name, the identifier, the type and where it comes from. */
export function searchText(t: T, suggestion: FieldSuggestion): string {
  return [
    suggestion.label,
    suggestion.key,
    fieldTypeLabel(t, suggestion.field_type),
    ...(suggestion.origins ?? []).map((origin) => originLabel(t, origin)),
  ].join(" ");
}

/**
 * The field as it will be created here. Comparisons with a field this type does not have
 * are left behind: they would block its publication.
 */
export function fieldFromSuggestion(
  suggestion: FieldSuggestion,
  fieldKeys: string[],
) {
  const { rules, dropped } = withoutDanglingChecks(
    suggestion.validation_rules ?? {},
    fieldKeys,
  );
  return {
    droppedChecks: dropped,
    field: {
      key: suggestion.key,
      label: suggestion.label,
      description: suggestion.description ?? "",
      ai_optimized_description: suggestion.ai_optimized_description ?? "",
      field_type: suggestion.field_type,
      required: suggestion.required,
      validation_rules: rules,
      accepted_sources: suggestion.from_template_only
        ? ["email_body", "attachment"]
        : (suggestion.accepted_sources ?? []),
      allowed_document_types: suggestion.allowed_document_types ?? [],
      is_active: true,
      order_index: fieldKeys.length,
    },
  };
}
