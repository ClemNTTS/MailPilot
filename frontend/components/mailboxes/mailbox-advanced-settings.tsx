"use client";

import { type UseFormReturn } from "react-hook-form";
import { useTranslations } from "use-intl";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Field } from "./field";
import { type FormValues } from "./mailbox-model";

export function MailboxAdvancedSettings({
  form,
  selectedProviderId,
  connectionMethod,
  showAdvanced,
  setShowAdvanced,
}: {
  form: UseFormReturn<FormValues>;
  selectedProviderId: string;
  connectionMethod: "password" | "oauth";
  showAdvanced: boolean;
  setShowAdvanced: (value: boolean) => void;
}) {
  const t = useTranslations();

  return (
    <details
      className="rounded-xl border bg-muted/30 p-3"
      open={showAdvanced}
      onToggle={(event) => setShowAdvanced(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("mailboxes.form.advanced")}
        {selectedProviderId !== "custom" && (
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            IMAP {form.watch("host")}:{form.watch("port")} · SMTP{" "}
            {form.watch("smtp_host")}:{form.watch("smtp_port")}
          </span>
        )}
      </summary>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field
          label={t("mailboxes.form.displayName")}
          error={form.formState.errors.name?.message}
        >
          <Input
            placeholder={t("mailboxes.form.displayNamePlaceholder")}
            {...form.register("name")}
          />
        </Field>
        {selectedProviderId !== "mailpit" &&
          connectionMethod === "password" && (
            <Field
              label={t("mailboxes.form.username")}
              error={form.formState.errors.username?.message}
            >
              <Input
                autoComplete="username"
                placeholder={t("mailboxes.form.usernamePlaceholder")}
                {...form.register("username")}
              />
            </Field>
          )}
        <Field
          label={t("mailboxes.form.imapHost")}
          error={form.formState.errors.host?.message}
        >
          <Input {...form.register("host")} />
        </Field>
        <Field
          label={t("mailboxes.form.imapPort")}
          error={form.formState.errors.port?.message}
        >
          <Input type="number" {...form.register("port")} />
        </Field>
        <Field
          label={t("mailboxes.form.smtpHost")}
          error={form.formState.errors.smtp_host?.message}
        >
          <Input {...form.register("smtp_host")} />
        </Field>
        <Field
          label={t("mailboxes.form.smtpPort")}
          error={form.formState.errors.smtp_port?.message}
        >
          <Input type="number" {...form.register("smtp_port")} />
        </Field>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="smtp-security">
            {t("mailboxes.form.smtpSecurity")}
          </Label>
          <NativeSelect id="smtp-security" {...form.register("smtp_security")}>
            <option value="auto">
              {t("mailboxes.form.smtpSecurityOptions.auto")}
            </option>
            <option value="ssl">
              {t("mailboxes.form.smtpSecurityOptions.ssl")}
            </option>
            <option value="starttls">
              {t("mailboxes.form.smtpSecurityOptions.starttls")}
            </option>
            <option value="plain">
              {t("mailboxes.form.smtpSecurityOptions.plain")}
            </option>
          </NativeSelect>
        </div>
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...form.register("use_tls")}
          />
          {t("mailboxes.form.imapTls")}
        </label>
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...form.register("sync_enabled")}
          />
          {t("mailboxes.form.syncEnabled")}
        </label>
        <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...form.register("auto_reply_enabled")}
          />
          {t("mailboxes.form.autoReply")}
        </label>
      </div>
    </details>
  );
}
