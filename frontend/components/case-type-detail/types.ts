import type { components } from "@/lib/api-schema";

export type CaseType = components["schemas"]["CaseTypeOut"];
export type ResponseTemplate = components["schemas"]["ResponseTemplate"];
export type Field = components["schemas"]["FieldOut"];
export type FieldType = Field["field_type"];
/** The form of a field: what the person is typing, not an answer of the server. */
export type FieldDraft = {
  key: string;
  label: string;
  description: string;
  ai_optimized_description?: string;
  field_type: FieldType;
  required: boolean;
  validation_rules: Record<string, unknown>;
  accepted_sources: string[];
  allowed_document_types: string[];
  is_active: boolean;
  order_index: number;
};
export type ConfigurationResult = components["schemas"]["ConfigurationTestOut"];
export type EmailPreview = components["schemas"]["CaseTypeEmailPreview"];
