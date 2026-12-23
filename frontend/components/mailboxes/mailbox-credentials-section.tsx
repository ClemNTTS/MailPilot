"use client";

import { CircleAlert, ExternalLink } from "lucide-react";
import { type UseFormReturn } from "react-hook-form";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Field } from "./field";
import {
  oauthCompany,
  type FormValues,
  type Mailbox,
  type ProviderPreset,
} from "./mailbox-model";

export function MailboxCredentialsSection({
  form,
  editing,
  selectedProvider,
  selectedProviderId,
  connectionMethod,
  setConnectionMethod,
}: {
  form: UseFormReturn<FormValues>;
  editing: Mailbox | undefined;
  selectedProvider: ProviderPreset;
  selectedProviderId: string;
  connectionMethod: "password" | "oauth";
  setConnectionMethod: (value: "password" | "oauth") => void;
}) {
  const t = useTranslations();
  const setupSteps = selectedProvider.setup_steps ?? [];

  return (
    <>
      {(selectedProvider.oauth_ready || selectedProvider.oauth_demo) && (
        <div className="space-y-2">
          <Label htmlFor="connection-method">
            {t("mailboxes.form.connectionMethod")}
          </Label>
          <NativeSelect
            id="connection-method"
            value={connectionMethod}
            onChange={(event) =>
              setConnectionMethod(event.target.value as "password" | "oauth")
            }
          >
            <option value="oauth">
              {selectedProvider.oauth_ready
                ? t("mailboxes.form.oauthOption", {
                    provider: oauthCompany(selectedProvider.oauth_provider),
                  })
                : t("mailboxes.form.simulatedOption")}
            </option>
            <option value="password">
              {t("mailboxes.form.mailboxPassword")}
            </option>
          </NativeSelect>
        </div>
      )}

      {connectionMethod === "oauth" ? (
        <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
          {t("mailboxes.form.oauthNote")}
        </div>
      ) : selectedProviderId === "mailpit" ? (
        <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
          {t("mailboxes.form.mailpitNote")}
        </div>
      ) : (
        <>
          {selectedProvider.notice && (
            <Alert>
              <CircleAlert className="size-4" />
              <AlertTitle>{t("mailboxes.form.goodToKnow")}</AlertTitle>
              <AlertDescription>
                {selectedProvider.notice}
                {selectedProvider.oauth_provider &&
                  !selectedProvider.oauth_ready && (
                    <a
                      className="mt-1 block font-medium underline"
                      href="/settings#connexions"
                    >
                      {t("mailboxes.form.prepareOauth", {
                        provider: oauthCompany(selectedProvider.oauth_provider),
                      })}
                    </a>
                  )}
              </AlertDescription>
            </Alert>
          )}
          {setupSteps.length > 0 && !editing && (
            <div className="rounded-xl border bg-primary/5 p-4">
              <p className="text-sm font-medium">
                {setupSteps.length > 1
                  ? t("mailboxes.form.beforeContinuing")
                  : t("mailboxes.form.whatYouNeed")}
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                {setupSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {selectedProvider.setup_url && (
                <Button asChild size="sm" variant="outline" className="mt-3">
                  <a
                    href={selectedProvider.setup_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {selectedProvider.requires_app_password
                      ? t("mailboxes.form.createAppPassword")
                      : t("mailboxes.form.openProviderPage")}
                    <ExternalLink />
                  </a>
                </Button>
              )}
            </div>
          )}
          <Field
            label={
              selectedProvider.requires_app_password
                ? editing
                  ? t("mailboxes.form.appPasswordKeep")
                  : t("mailboxes.form.appPassword")
                : editing
                  ? t("mailboxes.form.mailboxPasswordKeep")
                  : t("mailboxes.form.mailboxPassword")
            }
          >
            <Input
              type="password"
              autoComplete="new-password"
              {...form.register("password")}
            />
          </Field>
        </>
      )}
    </>
  );
}
