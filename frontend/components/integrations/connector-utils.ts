import { type T } from "@/lib/i18n";

import type { FormState } from "./types";

// The events a connector can listen to; each has its texts in `messages/*/integrations.json`.
const eventKeys = [
  "case.completed",
  "case.approved",
  "case.rejected",
  "case.exception",
  "case.incomplete",
] as const;
type EventKey = (typeof eventKeys)[number];
type EventId =
  | "finished"
  | "case_completed"
  | "case_approved"
  | "case_rejected"
  | "case_exception"
  | "case_incomplete";
const isEvent = (key: string): key is EventKey =>
  (eventKeys as readonly string[]).includes(key);
const eventId = (key: EventKey) => key.replace(".", "_") as EventId;
/** The name of an event; one the screens do not know is shown as the server names it. */
export const eventLabel = (t: T, key: string) =>
  isEvent(key) ? t(`integrations.events.${eventId(key)}.label`) : key;
// A case ends either on its own or after a review: two events, one choice in the form.
const finished: string[] = ["case.completed", "case.approved"];
export type Choice = { id: string; events: string[]; text: EventId };
const finishedChoice: Choice = {
  id: "finished",
  events: finished,
  text: "finished",
};
const single = (key: EventKey): Choice => ({
  id: key,
  events: [key],
  text: eventId(key),
});
export const coversOneOf = (keys: string[]) =>
  finished.filter((key) => keys.includes(key)).length === 1;
// A connector listening to only one of the two keeps its two separate choices.
export const choicesFor = (keys: string[]): Choice[] => [
  ...(coversOneOf(keys)
    ? eventKeys.filter((key) => finished.includes(key)).map(single)
    : [finishedChoice]),
  ...eventKeys.filter((key) => !finished.includes(key)).map(single),
];
export const eventLabels = (t: T, keys: string[]) =>
  finished.every((key) => keys.includes(key))
    ? [
        t("integrations.events.finished.label"),
        ...keys
          .filter((key) => !finished.includes(key))
          .map((key) => eventLabel(t, key)),
      ]
    : keys.map((key) => eventLabel(t, key));
export const sameSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every((item) => right.includes(item));
const deliveryStatuses = [
  "delivered",
  "failed",
  "queued",
  "sending",
  "cancelled",
] as const;
/** The state of a delivery; one the screens do not know is shown as the server names it. */
export const deliveryLabel = (t: T, status: string) => {
  const known = deliveryStatuses.find((item) => item === status);
  return known ? t(`integrations.delivery.${known}`) : status;
};
export const blank: FormState = {
  name: "",
  endpoint_url: "",
  event_types: finished,
  payload_kind: "case",
  template_id: "",
  case_type_id: "",
  secret: "",
  secret_visible: false,
  remove_secret: false,
};

export const megabytes = (bytes: number) => Math.round(bytes / 1048576);
export const moment = (locale: string, value: string | null) =>
  value
    ? new Date(`${value}Z`).toLocaleString(locale, {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
export const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
export function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
