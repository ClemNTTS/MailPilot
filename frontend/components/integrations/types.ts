import type { components } from "@/lib/api-schema";

export type PayloadKind = "case" | "document";
// CONTRACT: ConnectorOut — payload_kind is a string, the form needs "case" | "document"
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
export type Delivery = components["schemas"]["DeliveryOut"];
export type SendResult = components["schemas"]["DeliveryResultOut"];
export type Options = components["schemas"]["ConnectorOptionsOut"];
export type Example = components["schemas"]["ConnectorExampleOut"];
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
