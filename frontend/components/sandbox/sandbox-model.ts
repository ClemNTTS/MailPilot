import { z } from "zod";

import type { components } from "@/lib/api-schema";
import { type T } from "@/lib/i18n";

export type CaseType = components["schemas"]["CaseTypeOut"];
export type SandboxValue = {
  key: string;
  label: string;
  found: boolean;
  raw_value?: string;
  normalized_value?: unknown;
  confidence: number;
  result: string;
  explanation?: string;
  source?: { type: string; filename?: string; excerpt?: string };
};
/** A trial whose result is spelled out (see the CONTRACT notes where it is read). */
export type SandboxRun = Omit<
  components["schemas"]["SandboxRunOut"],
  "result_snapshot"
> & {
  result_snapshot: {
    values: SandboxValue[];
    validations: Array<{
      key: string;
      label: string;
      result: string;
      explanation: string;
      evidence?: SandboxValue["source"];
    }>;
    timeline: Array<{
      index: number;
      step: string;
      status: string;
      detail: string;
      duration_ms?: number;
      attempts?: number;
    }>;
    completeness: number;
    decision: string;
    missing_fields: string[];
    prompt_injection_detected: boolean;
    reply_preview: { subject: string; body: string };
    rag: { status: string; conclusion: string; citations: unknown[] };
    safety: {
      production_writes: number;
      emails_sent: number;
      files_persisted: number;
      prompt_injection_ignored: boolean;
    };
    service_mode_used: string;
    execution?: {
      duration_ms: number;
      provider?: string;
      model?: string;
      tokens: number;
      estimated_cost: number;
    };
  };
};
export type SandboxComparison = {
  changes: Array<{
    key: string;
    before?: SandboxValue;
    after?: SandboxValue;
  }>;
};

/** The form's rules, with their messages in the language of the screens. */
export const formSchema = (t: T) =>
  z.object({
    case_type_id: z.string().min(1, t("sandbox.validation.caseType")),
    name: z.string().min(2, t("sandbox.validation.name")),
    sender: z.string().email(t("sandbox.validation.sender")),
    subject: z.string().min(1, t("sandbox.validation.subject")),
    body: z.string().min(1, t("sandbox.validation.body")),
    raw_eml: z.string().optional(),
    service_mode: z.enum(["simulated", "real"]),
  });
export type FormValues = z.infer<ReturnType<typeof formSchema>>;
export type AttachmentInput = {
  filename: string;
  mime_type: string;
  extracted_text: string;
};

const resultKeys = {
  pass: "labels.validation.pass",
  warning: "labels.validation.warning",
  missing: "labels.validation.missing",
  optional_missing: "labels.validation.optional_missing",
  human_review: "labels.validation.human_review",
  complete: "labels.status.complete",
  incomplete: "labels.status.incomplete",
} as const;

/** A result in plain words; one the screens do not know is shown as the server names it. */
export const resultLabel = (t: T, result: string) =>
  Object.hasOwn(resultKeys, result)
    ? t(resultKeys[result as keyof typeof resultKeys])
    : result;

// The simulated services read these French labels: the sample stays as it is in every language.
export const sampleSender = "fournisseur@exemple.fr";
export const sampleBody =
  "Raison sociale : Exemple SAS\nIBAN : FR7630006000011234567890189";
