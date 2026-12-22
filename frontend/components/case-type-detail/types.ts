export type CaseType = {
  id: string;
  family_id: string;
  name: string;
  description: string;
  version: number;
  status: "draft" | "published";
  is_active: boolean;
  published_at?: string;
  response_templates: Record<string, ResponseTemplate>;
  decision_rules: Record<string, unknown>;
};
export type ResponseTemplate = { subject: string; body: string };
export type Field = {
  id: string;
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
export type FieldDraft = Omit<Field, "id">;
export type ConfigurationResult = {
  valid_configuration: boolean;
  configuration_errors: string[];
  outcomes: Array<{ key: string; result: string; message?: string }>;
  would_publish: boolean;
};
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
