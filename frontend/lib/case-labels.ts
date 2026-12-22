import type { BadgeTone } from "./case-status";
import type { T } from "./i18n";

type Tones<K extends string> = Record<K, BadgeTone | undefined>;
type Labelled = { label: string; tone: BadgeTone };

/** The label and tone of a known key; an unknown key is shown as it came. */
function lookup<K extends string>(
  tones: Tones<K>,
  key: string | undefined,
  label: (key: K) => string,
  aliases: Record<string, K> = {},
): Labelled {
  const known = key === undefined ? undefined : (aliases[key] ?? key);
  if (known !== undefined && Object.hasOwn(tones, known))
    return {
      label: label(known as K),
      tone: tones[known as K] ?? "secondary",
    };
  return { label: key ?? "—", tone: "secondary" };
}

// Each map lists the keys that have a text in `messages/*/labels.json`, with their tone.
const risks = {
  low: "success",
  medium: "warning",
  high: "destructive",
} satisfies Tones<string>;
const priorities = {
  low: undefined,
  normal: undefined,
  high: "warning",
  urgent: "destructive",
} satisfies Tones<string>;
const reviewStatuses = {
  open: "warning",
  claimed: undefined,
  in_progress: undefined,
  approved: "success",
  rejected: "destructive",
  resolved: "success",
  closed: undefined,
} satisfies Tones<string>;
const validationResults = {
  pass: "success",
  warning: "warning",
  fail: "destructive",
  blocked: "destructive",
  human_review: "warning",
  missing: undefined,
  optional_missing: undefined,
} satisfies Tones<string>;
const severities = {
  info: undefined,
  low: undefined,
  medium: undefined,
  warning: undefined,
  high: undefined,
  blocking: undefined,
  critical: undefined,
} satisfies Tones<string>;
const runStatuses = {
  queued: undefined,
  pending: undefined,
  running: undefined,
  waiting: "warning",
  completed: "success",
  failed: "destructive",
  skipped: undefined,
} satisfies Tones<string>;
const triggers = {
  automatic: undefined,
  email: undefined,
  manual: undefined,
  correction: undefined,
  portal: undefined,
  scheduled: undefined,
} satisfies Tones<string>;
const steps = {
  ingestion: undefined,
  security: undefined,
  antivirus: undefined,
  text_extraction: undefined,
  classification: undefined,
  structured_extraction: undefined,
  normalization: undefined,
  validation: undefined,
  completeness: undefined,
  decision: undefined,
  automatic_response: undefined,
  rag: undefined,
  review: undefined,
  indexing: undefined,
} satisfies Tones<string>;
// The sandbox plays a shorter pipeline with a few steps of its own.
const sandboxSteps = {
  ingestion: undefined,
  attachments: undefined,
  text_ocr: undefined,
  completeness_risk: undefined,
  reply: undefined,
} satisfies Tones<string>;
const sources = {
  email: undefined,
  attachment: undefined,
  combined: undefined,
  human: undefined,
  portal: undefined,
  external: undefined,
} satisfies Tones<string>;
const linkStatuses = {
  active: "success",
  used: undefined,
  expired: undefined,
  revoked: undefined,
} satisfies Tones<string>;
const attachmentStatuses = {
  queued: undefined,
  completed: "success",
  empty: "warning",
  failed: "destructive",
  quarantined: "destructive",
} satisfies Tones<string>;
const versionStatuses = {
  draft: undefined,
  published: undefined,
  archived: undefined,
} satisfies Tones<string>;

export const attachmentStatusLabel = (t: T, key?: string) =>
  lookup(attachmentStatuses, key, (id) => t(`labels.attachmentStatus.${id}`));
export const stepKeys = Object.keys(steps);
export const stepLabel = (t: T, key?: string) =>
  lookup(steps, key, (id) => t(`labels.step.${id}`)).label;
export const sandboxStepLabel = (t: T, key?: string) =>
  key !== undefined && Object.hasOwn(sandboxSteps, key)
    ? lookup(sandboxSteps, key, (id) => t(`labels.sandboxStep.${id}`)).label
    : stepLabel(t, key);
export const versionStatusLabel = (t: T, key?: string) =>
  lookup(versionStatuses, key, (id) => t(`labels.versionStatus.${id}`)).label;
export const riskLabel = (t: T, key?: string) =>
  lookup(risks, key, (id) => t(`labels.risk.${id}`));
export const priorityLabel = (t: T, key?: string) =>
  lookup(priorities, key, (id) => t(`labels.priority.${id}`));
export const reviewStatusLabel = (t: T, key?: string) =>
  lookup(reviewStatuses, key, (id) => t(`labels.reviewStatus.${id}`));
export const validationLabel = (t: T, key?: string) =>
  lookup(validationResults, key, (id) => t(`labels.validation.${id}`), {
    passed: "pass",
    failed: "fail",
  });
export const severityLabel = (t: T, key?: string) =>
  lookup(severities, key, (id) => t(`labels.severity.${id}`)).label;
export const runStatusLabel = (t: T, key?: string) =>
  lookup(runStatuses, key, (id) => t(`labels.runStatus.${id}`));
export const triggerLabel = (t: T, key?: string) =>
  lookup(triggers, key, (id) => t(`labels.trigger.${id}`), {
    email_import: "email",
    ingestion: "email",
    retry: "manual",
  }).label;
export const sourceLabel = (t: T, key?: string) =>
  lookup(sources, key, (id) => t(`labels.source.${id}`), {
    email_body: "email",
    external_portal: "portal",
  }).label;
export const linkStatusLabel = (t: T, key?: string) =>
  lookup(linkStatuses, key, (id) => t(`labels.linkStatus.${id}`));

/** Display tiers only: the acceptance threshold itself lives in the case type. */
export function confidenceTone(confidence: number): BadgeTone {
  if (confidence >= 0.85) return "success";
  if (confidence >= 0.5) return "warning";
  return "destructive";
}
