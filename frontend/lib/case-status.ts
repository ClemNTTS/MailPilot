import type { T } from "./i18n";

export type BadgeTone =
  "default" | "secondary" | "success" | "warning" | "destructive" | "outline";

/** Every status the screens name, in the order a filter lists them. */
export const statusKeys = [
  "received",
  "processing",
  "incomplete",
  "complete",
  "human_review",
  "blocked",
  "approved",
  "rejected",
  "completed",
  "failed",
  "warning_sent",
  "off_topic",
] as const;
type Status = (typeof statusKeys)[number];

const statusTones: Record<string, BadgeTone> = {
  complete: "success",
  approved: "success",
  completed: "success",
  human_review: "warning",
  incomplete: "warning",
  warning_sent: "warning",
  blocked: "destructive",
  rejected: "destructive",
  failed: "destructive",
};

/** A status in the language of the screens; an unknown one keeps its code. */
export function statusLabel(t: T, status: string): string {
  return (statusKeys as readonly string[]).includes(status)
    ? t(`labels.status.${status as Status}`)
    : status;
}

export function statusTone(status: string): BadgeTone {
  return statusTones[status] ?? "secondary";
}

/** Statuses a case reaches without waiting on a person or on the sender. */
export const settledStatuses = ["complete", "approved", "completed"];
