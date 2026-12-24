"use client";

import { type UseQueryResult } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { type Dispatch, type SetStateAction } from "react";
import { type UseFormReturn } from "react-hook-form";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Field } from "./field";
import { MailboxAdvancedSettings } from "./mailbox-advanced-settings";
import { MailboxCredentialsSection } from "./mailbox-credentials-section";
import { MailboxOtherCaseTypes } from "./mailbox-other-case-types";
import {
  type CaseType,
  type FormValues,
  type Mailbox,
  type ProviderPreset,
} from "./mailbox-model";
import { MailboxProviderSection } from "./mailbox-provider-section";
import { type MailboxMutations } from "./use-mailbox-mutations";

export function MailboxFormDialog({
  dialogOpen,
  setDialogOpen,
  form,
  save,
  editing,
  recognised,
  selectedProvider,
  selectedProviderId,
  detectionMessage,
  emailAddress,
  detecting,
  chooserOpen,
  setChooserOpen,
  providers,
  applyProvider,
  connectionMethod,
  setConnectionMethod,
  caseTypes,
  showAdvanced,
  setShowAdvanced,
}: {
  dialogOpen: boolean;
  setDialogOpen: (value: boolean) => void;
  form: UseFormReturn<FormValues>;
  save: MailboxMutations["save"];
  editing: Mailbox | undefined;
  recognised: boolean;
  selectedProvider: ProviderPreset | undefined;
  selectedProviderId: string;
  detectionMessage: string;
  emailAddress: string;
  detecting: boolean;
  chooserOpen: boolean;
  setChooserOpen: Dispatch<SetStateAction<boolean>>;
  providers: UseQueryResult<ProviderPreset[]>;
  applyProvider: (provider: ProviderPreset) => void;
  connectionMethod: "password" | "oauth";
  setConnectionMethod: (value: "password" | "oauth") => void;
  caseTypes: UseQueryResult<CaseType[]>;
  showAdvanced: boolean;
  setShowAdvanced: (value: boolean) => void;
}) {
  const t = useTranslations();

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto">
        <form
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
          className="space-y-5"
        >
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t("mailboxes.form.editTitle")
                : t("mailboxes.form.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("mailboxes.form.description")}
            </DialogDescription>
          </DialogHeader>
          <input type="hidden" {...form.register("provider")} />
          <Field
            label={t("mailboxes.form.email")}
            error={form.formState.errors.email_address?.message}
          >
            <Input
              type="email"
              autoFocus={!editing}
              placeholder={t("mailboxes.form.emailPlaceholder")}
              {...form.register("email_address")}
            />
          </Field>

          <MailboxProviderSection
            recognised={recognised}
            selectedProvider={selectedProvider}
            selectedProviderId={selectedProviderId}
            detectionMessage={detectionMessage}
            emailAddress={emailAddress}
            detecting={detecting}
            chooserOpen={chooserOpen}
            setChooserOpen={setChooserOpen}
            providers={providers}
            applyProvider={applyProvider}
          />

          {recognised && selectedProvider && (
            <>
              <MailboxCredentialsSection
                form={form}
                editing={editing}
                selectedProvider={selectedProvider}
                selectedProviderId={selectedProviderId}
                connectionMethod={connectionMethod}
                setConnectionMethod={setConnectionMethod}
              />

              <div className="space-y-2">
                <Label htmlFor="mailbox-case-type">
                  {t("mailboxes.form.caseType")}
                </Label>
                <NativeSelect
                  id="mailbox-case-type"
                  {...form.register("case_type_id")}
                >
                  <option value="">{t("mailboxes.form.noCaseType")}</option>
                  {caseTypes.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <MailboxOtherCaseTypes form={form} caseTypes={caseTypes.data} />

              <MailboxAdvancedSettings
                form={form}
                selectedProviderId={selectedProviderId}
                connectionMethod={connectionMethod}
                showAdvanced={showAdvanced}
                setShowAdvanced={setShowAdvanced}
              />
            </>
          )}

          {save.error && (
            <Alert variant="destructive">
              <AlertDescription>{save.error.message}</AlertDescription>
            </Alert>
          )}
          {Object.keys(form.formState.errors).length > 0 && !showAdvanced && (
            <p className="text-sm text-destructive">
              {t("mailboxes.form.incomplete")}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={save.isPending || !recognised}>
              {save.isPending
                ? t("mailboxes.form.saving")
                : connectionMethod === "oauth"
                  ? t("mailboxes.form.saveAndAuthorise")
                  : t("mailboxes.form.saveAndTest")}
              <Play className="size-4" />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
