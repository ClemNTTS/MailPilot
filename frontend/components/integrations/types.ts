import type { components } from "@/lib/api-schema";

export type PayloadKind = components["schemas"]["ConnectorOut"]["payload_kind"];
export type Connector = components["schemas"]["ConnectorOut"];
export type ConnectorUpdate = components["schemas"]["ConnectorUpdate"];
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
