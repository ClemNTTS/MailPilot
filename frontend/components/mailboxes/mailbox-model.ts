import { z } from "zod";

import { type T } from "@/lib/i18n";

export type Mailbox = {
  id: string;
  name: string;
  email_address: string;
  provider: string;
  host: string;
  port: number;
  smtp_host?: string;
  smtp_port: number;
  smtp_security: "auto" | "ssl" | "starttls" | "plain";
  username: string;
  use_tls: boolean;
  sync_enabled: boolean;
  auto_reply_enabled: boolean;
  case_type_id?: string;
  status: string;
  last_uid_processed?: number;
  last_sync_at?: string;
  last_sync_duration_ms?: number;
  last_sync_message_count?: number;
  last_sync_error?: string;
  auth_mode: "password" | "oauth";
  /** The examples' inbox, made by the application: it is not edited. */
  is_example?: boolean;
};
export type CaseType = { id: string; name: string; status?: string };
export type Diagnostic = {
  service: string;
  ok: boolean;
  message: string;
  suggestion?: string;
};
export type ProviderPreset = {
  id: string;
  label: string;
  description: string;
  imap_host: string;
  imap_port: number;
  imap_tls: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_security: "auto" | "ssl" | "starttls" | "plain";
  username_hint: string;
  credential_hint: string;
  help_url?: string;
  requires_app_password: boolean;
  oauth_ready: boolean;
  oauth_demo: boolean;
  oauth_provider?: "gmail" | "microsoft" | null;
  password_supported: boolean;
  setup_steps: string[];
  setup_url?: string | null;
  notice?: string | null;
  domains: string[];
};
export type Detection = { provider: ProviderPreset; confidence: number };

export function buildSchema(t: T) {
  return z.object({
    provider: z.string().min(2),
    name: z.string().trim(),
    email_address: z.string().trim().email(t("mailboxes.validation.email")),
    host: z.string().trim().min(3, t("mailboxes.validation.imapHost")),
    port: z.coerce.number<number>().int().min(1).max(65535),
    smtp_host: z.string().trim().min(3, t("mailboxes.validation.smtpHost")),
    smtp_port: z.coerce.number<number>().int().min(1).max(65535),
    smtp_security: z.enum(["auto", "ssl", "starttls", "plain"]),
    username: z.string().trim(),
    password: z.string(),
    use_tls: z.boolean(),
    sync_enabled: z.boolean(),
    auto_reply_enabled: z.boolean(),
    case_type_id: z.string(),
  });
}
export type FormValues = z.infer<ReturnType<typeof buildSchema>>;

export const defaults: FormValues = {
  provider: "custom",
  name: "",
  email_address: "",
  host: "",
  port: 993,
  smtp_host: "",
  smtp_port: 465,
  smtp_security: "auto",
  username: "",
  password: "",
  use_tls: true,
  sync_enabled: true,
  auto_reply_enabled: true,
  case_type_id: "",
};

/**
 * A box that only sends: its IMAP host is under `.invalid`, a name reserved to
 * never resolve, and it is not collected. The demo Mailpit box is one.
 */
export function isSendOnly(mailbox: Mailbox) {
  return mailbox.host.endsWith(".invalid") && !mailbox.sync_enabled;
}

export function mailboxStatusLabel(t: T, status: string) {
  if (status === "connected_simulated")
    return t("mailboxes.status.connectedSimulated");
  if (status === "connected") return t("mailboxes.status.connected");
  if (status === "failed") return t("mailboxes.status.failed");
  if (status === "syncing") return t("mailboxes.status.syncing");
  return t("mailboxes.status.pending");
}

/** The company behind a one-click connection: a proper noun, the same in every language. */
export function oauthCompany(provider: ProviderPreset["oauth_provider"]) {
  return provider === "gmail" ? "Google" : "Microsoft";
}
export type DiagnosticState = {
  mailbox: Mailbox;
  checks: Diagnostic[];
  message: string;
};
