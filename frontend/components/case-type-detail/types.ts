import type { components } from "@/lib/api-schema";

export type CaseType = components["schemas"]["CaseTypeOut"];
export type ResponseTemplate = components["schemas"]["ResponseTemplate"];
/** A case type whose replies are known to be a subject and a body (see the CONTRACT note where it is read). */
export type CaseTypeDetail = Omit<CaseType, "response_templates"> & {
  response_templates?: Record<string, ResponseTemplate>;
};
export type Field = components["schemas"]["FieldOut"];
/** The form of a field: what the person is typing, not an answer of the server. */
export type FieldDraft = {
  key: string;
  label: string;
  description: string;
  ai_optimized_description?: string;
  field_type: string;
  required: boolean;
  validation_rules: Record<string, unknown>;
  accepted_sources: string[];
  allowed_document_types: string[];
  is_active: boolean;
  order_index: number;
};
export type ConfigurationResult = components["schemas"]["ConfigurationTestOut"];
export type EmailPreview = {
  email: { subject: string; sender: string; body_excerpt: string };
  attachments: Array<{
    filename: string;
    detected_mime: string;
    size: number;
    status: string;
    security_reason?: string;
    characters: number;
    page_count?: number;
  }>;
  values: Array<{
    key: string;
    label: string;
    found: boolean;
    raw_value?: string;
    confidence: number;
    result: string;
    explanation?: string;
    source?: { type: string; filename?: string; excerpt?: string };
  }>;
  missing_fields: string[];
  prompt_injection_detected: boolean;
  metrics: { provider?: string; model?: string; tokens?: number };
};
