import type { T } from "@/lib/i18n";

export type CatalogField = {
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  allowed_document_types: string[];
};
export type Preset = {
  key: string;
  version: number;
  name: string;
  summary: string;
  fields: CatalogField[];
  expected_documents: string[];
  coherence_rules: string[];
  thresholds: { automatic: number; human_review: number };
  procedure: string;
  demo: string[];
  template?: { name: string; title: string; lines: string[] };
  installed: boolean;
  installed_case_type_id?: string;
  installed_catalog_version?: number;
  update_available: boolean;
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

export type InstalledType = {
  id: string;
  name: string;
  version: number;
  status: string;
};
