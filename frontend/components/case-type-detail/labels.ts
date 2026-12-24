import type { T } from "@/lib/i18n";

import type { FieldDraft, ResponseTemplate } from "./types";

export const emptyField: FieldDraft = {
  key: "",
  label: "",
  description: "",
  ai_optimized_description: "",
  field_type: "text",
  required: false,
  validation_rules: {},
  accepted_sources: ["email_body", "attachment"],
  allowed_document_types: [],
  is_active: true,
  order_index: 0,
};
// The types that have a text in `messages/*/caseTypes.json`; another one is shown as it came.
export const fieldTypes = [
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
export function fieldTypeLabel(t: T, type: string): string {
  const known = fieldTypes.find((item) => item === type);
  return known ? t(`caseTypes.fieldType.${known}`) : type;
}
export const replyKinds = [
  "acknowledgement",
  "incomplete",
  "complete",
  "warning",
  "off_topic",
] as const;
export function replyLabel(t: T, kind: string): string {
  const known = replyKinds.find((item) => item === kind);
  return known ? t(`caseTypes.replies.kind.${known}`) : kind;
}
/** The replies a type starts with, written in the language of whoever configures it. */
export function defaultResponseTemplates(
  t: T,
): Record<string, ResponseTemplate> {
  return Object.fromEntries(
    replyKinds.map((kind) => [
      kind,
      {
        subject: t(`caseTypes.replies.defaults.${kind}Subject`),
        body: t(`caseTypes.replies.defaults.${kind}Body`),
      },
    ]),
  );
}
