export type PayloadKind = "case" | "document";
export type Connector = {
  id: string;
  name: string;
  connector_type: string;
  endpoint_url: string;
  event_types: string[];
  status: "enabled" | "disabled";
  payload_kind: PayloadKind;
  template: {
    id: string | null;
    name: string | null;
    version: number | null;
    file_type: string | null;
    available: boolean;
    problem: string | null;
  } | null;
  case_type: { family: string; name: string | null } | null;
  has_secret: boolean;
  last_delivery_at: string | null;
  last_delivery_error: string | null;
};
export type Delivery = {
  id: string;
  event_type: string;
  case_reference: string | null;
  status: string;
  attempt_count: number;
  response_status: number | null;
  response_excerpt: string | null;
  error: string | null;
  document_filename: string | null;
  is_test: boolean;
  can_retry: boolean;
  created_at: string;
};
export type SendResult = {
  status: string;
  response_status: number | null;
  response_excerpt: string | null;
  error: string | null;
};
export type Options = {
  templates: {
    id: string;
    name: string;
    version: number;
    file_type: string;
  }[];
  case_types: { id: string; family: string; name: string }[];
  max_document_bytes: number;
};
export type Example = {
  headers: Record<string, string>;
  body: unknown;
  signed: boolean;
  max_document_bytes: number;
};
export type FormState = {
  name: string;
  endpoint_url: string;
  event_types: string[];
  payload_kind: PayloadKind;
  template_id: string;
  case_type_id: string;
  secret: string;
  secret_visible: boolean;
  remove_secret: boolean;
};
