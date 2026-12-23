import { z } from "zod";

import type { components } from "@/lib/api-schema";
import { type T } from "@/lib/i18n";

/** A box as the server answers it, but for `smtp_security`, which its contract leaves a
 *  plain string while the form holds one of four values. */
export type Mailbox = Omit<
  components["schemas"]["MailboxOut"],
  "smtp_security"
> & {
  smtp_security: "auto" | "ssl" | "starttls" | "plain";
};
export type CaseType = components["schemas"]["CaseTypeOut"];
export type Diagnostic = components["schemas"]["ConnectionCheckOut"];
export type ProviderPreset = components["schemas"]["MailProviderPreset"];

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
