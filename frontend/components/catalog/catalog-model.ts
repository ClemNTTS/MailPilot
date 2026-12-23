import type { components } from "@/lib/api-schema";
import type { T } from "@/lib/i18n";

export type CatalogField = components["schemas"]["CatalogFieldOut"];
export type Preset = components["schemas"]["CatalogPresetOut"];
// The types that have a text in `messages/*/catalog.json`.
const fieldTypes = [
  "text",
  "long_text",
  "integer",
  "decimal",
  "date",
  "datetime",
  "email",
  "phone",
  "iban",
  "address",
  "registration_number",
] as const;

/** The name of a kind of field; an unknown one is shown as it came. */
export function fieldTypeLabel(t: T, type: string): string {
  const known = fieldTypes.find((item) => item === type);
  return known ? t(`catalog.fieldTypes.${known}`) : type;
}

export type InstalledType = components["schemas"]["CaseTypeOut"];
