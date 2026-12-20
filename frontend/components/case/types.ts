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
