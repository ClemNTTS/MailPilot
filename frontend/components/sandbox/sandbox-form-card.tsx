"use client";

import { type UseMutationResult } from "@tanstack/react-query";
import { AlertTriangle, FlaskConical, Mail, Play, Upload } from "lucide-react";
import { type UseFormReturn } from "react-hook-form";
import { useTranslations } from "use-intl";

import {
  type AttachmentInput,
  type CaseType,
  type FormValues,
  type SandboxRun,
} from "@/components/sandbox/sandbox-model";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";
import { versionStatusLabel } from "@/lib/case-labels";

export function SandboxFormCard({
  form,
  caseTypes,
  create,
  attachments,
  importEml,
  importAttachments,
}: {
  form: UseFormReturn<FormValues>;
  caseTypes: CaseType[] | undefined;
  create: UseMutationResult<SandboxRun, Error, FormValues>;
  attachments: AttachmentInput[];
  importEml: (file?: File) => Promise<void>;
  importAttachments: (files?: FileList | null) => Promise<void>;
}) {
  const t = useTranslations();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-primary" />
          {t("sandbox.form.title")}
        </CardTitle>
        <CardDescription>{t("sandbox.form.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={form.handleSubmit((values) => create.mutate(values))}
        >
          <div className="space-y-2">
            <Label htmlFor="sandbox-case-type">
              {t("sandbox.form.caseType")}
            </Label>
            <NativeSelect
              id="sandbox-case-type"
              {...form.register("case_type_id")}
            >
              <option value="">{t("sandbox.form.chooseCaseType")}</option>
              {caseTypes?.map((item) => (
                <option key={item.id} value={item.id}>
                  {t("sandbox.form.caseTypeOption", {
                    name: item.name,
                    version: item.version,
                    status: versionStatusLabel(t, item.status),
                  })}
                </option>
              ))}
            </NativeSelect>
            {form.formState.errors.case_type_id && (
              <p className="text-xs text-destructive">
                {form.formState.errors.case_type_id.message}
              </p>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sandbox-name">{t("sandbox.form.name")}</Label>
              <Input id="sandbox-name" {...form.register("name")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sandbox-mode">{t("sandbox.form.mode")}</Label>
              <NativeSelect
                id="sandbox-mode"
                {...form.register("service_mode")}
              >
                <option value="simulated">
                  {t("sandbox.form.modeSimulated")}
                </option>
                <option value="real">{t("sandbox.form.modeReal")}</option>
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="sandbox-sender">{t("sandbox.form.sender")}</Label>
            <Input id="sandbox-sender" {...form.register("sender")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sandbox-subject">{t("sandbox.form.subject")}</Label>
            <Input id="sandbox-subject" {...form.register("subject")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sandbox-body">{t("sandbox.form.body")}</Label>
            <Textarea
              id="sandbox-body"
              className="min-h-36"
              {...form.register("body")}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm font-medium hover:bg-muted/50">
              <Mail className="h-4 w-4" />
              {t("sandbox.form.importEml")}
              <input
                className="sr-only"
                type="file"
                accept=".eml,message/rfc822"
                onChange={(event) => void importEml(event.target.files?.[0])}
              />
            </label>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm font-medium hover:bg-muted/50">
              <Upload className="h-4 w-4" />
              {t("sandbox.form.addAttachments")}
              <input
                className="sr-only"
                type="file"
                multiple
                onChange={(event) => void importAttachments(event.target.files)}
              />
            </label>
          </div>
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((item) => (
                <Badge key={item.filename} variant="secondary">
                  {item.filename}
                </Badge>
              ))}
            </div>
          )}
          {create.error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{create.error.message}</AlertDescription>
            </Alert>
          )}
          <Button className="w-full" disabled={create.isPending} type="submit">
            <Play className="h-4 w-4" />
            {create.isPending
              ? t("sandbox.form.pending")
              : t("sandbox.form.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
