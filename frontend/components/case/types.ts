export type ExtractedValue = {
  id: string;
  display_value?: string;
  confidence: number;
  source_type: string;
  source_email_id?: string | null;
  source_attachment_id?: string | null;
  source_excerpt?: string | null;
  source_page?: number | null;
  manually_corrected?: boolean;
  status?: string;
};
export type CaseValue = {
  field_id: string;
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  value?: ExtractedValue | null;
};
export type CaseEmail = {
  id: string;
  direction: string;
  sender: string;
  recipients: string[];
  subject: string;
  body_text: string;
  received_at: string;
  send_status?: string | null;
};
export type CaseAttachment = {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  status: string;
  page_count?: number | null;
  security_reason?: string | null;
  antivirus_status?: string | null;
  download_url: string;
};
export type PipelineStep = {
  id: string;
  name: string;
  status: string;
  attempts: number;
  started_at?: string;
  finished_at?: string;
  error?: string;
  metrics: Record<string, unknown>;
};
export type Detail = {
  case: {
    external_reference: string;
    title: string;
    sender_email: string;
    sender_name?: string;
    completeness_score: number;
    status: string;
    risk_level: string;
    current_step?: string;
    completed_at?: string;
  };
  emails: CaseEmail[];
  attachments: CaseAttachment[];
  values: CaseValue[];
  validations: Array<{
    id: string;
    title: string;
    explanation: string;
    result: string;
    severity: string;
    confidence: number;
  }>;
  procedure_citations: Array<{
    id: string;
    status: string;
    conclusion: string;
    excerpt?: string;
    page?: number;
    score: number;
    procedure_name?: string;
    procedure_version?: number;
  }>;
  reviews: Array<{
    id: string;
    reason: string;
    priority: string;
    status: string;
    decision?: string;
  }>;
  pipeline: Array<{
    id: string;
    status: string;
    trigger: string;
    started_at: string;
    finished_at?: string;
    error?: string;
    steps: PipelineStep[];
  }>;
  documents: Array<{
    id: string;
    filename: string;
    status: string;
    created_at: string;
    download_url: string;
    input_snapshot?: {
      template_version?: number;
      values?: Record<string, unknown>;
    };
  }>;
  templates: Array<{ id: string; name: string; file_type: string }>;
  audit: Array<{ id: string; created_at: string; message: string }>;
};
export type PortalLink = {
  id: string;
  recipient_email: string;
  allowed_field_keys: string[];
  requested_documents: string[];
  expires_at: string;
  max_uses: number;
  use_count: number;
  status: string;
  public_url?: string;
};
