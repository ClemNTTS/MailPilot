import type { components } from "@/lib/api-schema";
import type { T } from "@/lib/i18n";

export type CatalogField = {
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  allowed_document_types: string[];
};
/** A preset whose fields and template are spelled out (see the CONTRACT note where it is read). */
export type Preset = Omit<
  components["schemas"]["CatalogPresetOut"],
  "fields" | "template"
> & {
  fields: CatalogField[];
  template?: { name: string; title: string; lines: string[] } | null;
};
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
