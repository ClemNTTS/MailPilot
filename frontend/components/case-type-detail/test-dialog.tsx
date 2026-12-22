"use client";

import type { Dispatch, SetStateAction } from "react";
import { Beaker, FileUp } from "lucide-react";

import { useFormatter, useTranslations } from "use-intl";
import { validationLabel } from "@/lib/case-labels";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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

import { EmailPreviewResult } from "./email-preview-result";
import type { Field } from "./types";
import type { CaseTypeTests } from "./use-case-type-tests";

export function TestDialog({
  testDialog,
  setTestDialog,
  fields,
  tests,
}: {
  testDialog: boolean;
  setTestDialog: Dispatch<SetStateAction<boolean>>;
  fields: { data?: Field[] };
  tests: CaseTypeTests;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const {
    testValues,
    setTestValues,
    testEmailFile,
    setTestEmailFile,
    testConfiguration,
    testEmail,
  } = tests;
  const activeFields = (fields.data ?? []).filter(
    (field) => field.is_active ?? true,
  );
  return (
    <Dialog open={testDialog} onOpenChange={setTestDialog}>
      <DialogContent className="max-h-[90vh] sm:max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("caseTypes.test.title")}</DialogTitle>
          <DialogDescription>
            {t("caseTypes.test.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
          <div>
            <h3 className="font-medium">{t("caseTypes.test.emailTitle")}</h3>
            <p className="text-sm text-muted-foreground">
              {t("caseTypes.test.emailDescription")}
            </p>
          </div>
          <Input
            aria-label={t("caseTypes.test.emailFile")}
            type="file"
            accept=".eml,message/rfc822"
            onChange={(event) => setTestEmailFile(event.target.files?.[0])}
          />
          <Button
            variant="outline"
            disabled={!testEmailFile || testEmail.isPending}
            onClick={() => testEmail.mutate()}
          >
            <FileUp className="size-4" />
            {testEmail.isPending
              ? t("caseTypes.test.analysing")
              : t("caseTypes.test.analyse")}
          </Button>
          {testEmail.error && (
            <Alert variant="destructive">
              <AlertDescription>{testEmail.error.message}</AlertDescription>
            </Alert>
          )}
          {testEmail.data && <EmailPreviewResult preview={testEmail.data} />}
        </div>
        <div className="space-y-4 rounded-xl border p-4">
          <div>
            <h3 className="font-medium">{t("caseTypes.test.valuesTitle")}</h3>
            <p className="text-sm text-muted-foreground">
              {t("caseTypes.test.valuesDescription")}
            </p>
          </div>
          {activeFields.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {activeFields.map((field) => (
                <div key={field.key} className="flex flex-col gap-1.5">
                  <Label htmlFor={`test-${field.key}`}>
                    {field.label}
                    {field.required && (
                      <span className="text-muted-foreground">
                        {" "}
                        {t("caseTypes.test.required")}
                      </span>
                    )}
                  </Label>
                  <Input
                    id={`test-${field.key}`}
                    aria-label={t("caseTypes.test.valueLabel", {
                      label: field.label,
                    })}
                    placeholder={t("caseTypes.test.valuePlaceholder")}
                    value={testValues[field.key] ?? ""}
                    onChange={(event) =>
                      setTestValues({
                        ...testValues,
                        [field.key]: event.target.value,
                      })
                    }
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("caseTypes.test.noFields")}
            </p>
          )}
        </div>
        {testConfiguration.error && (
          <Alert variant="destructive">
            <AlertDescription>
              {testConfiguration.error.message}
            </AlertDescription>
          </Alert>
        )}
        {testConfiguration.data && (
          <Alert>
            <AlertTitle>
              {!testConfiguration.data.valid_configuration
                ? t("caseTypes.test.toFix")
                : testConfiguration.data.would_publish
                  ? t("caseTypes.test.allPass")
                  : t("caseTypes.test.wouldStop")}
            </AlertTitle>
            <AlertDescription>
              <ul className="mt-2 flex flex-col gap-2">
                {testConfiguration.data.configuration_errors.map(
                  (item, index) => (
                    <li key={`error-${index}`} className="text-destructive">
                      {item}
                    </li>
                  ),
                )}
                {testConfiguration.data.outcomes.map((item, index) => (
                  <li
                    key={`${item.key}-${index}`}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <Badge variant={validationLabel(t, item.result).tone}>
                      {validationLabel(t, item.result).label}
                    </Badge>
                    <span className="font-medium">
                      {format.list(
                        item.key
                          .split(":")
                          .map(
                            (key) =>
                              fields.data?.find((field) => field.key === key)
                                ?.label ?? key,
                          ),
                        { type: "conjunction" },
                      )}
                    </span>
                    <span className="text-muted-foreground">
                      {item.message}
                    </span>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button
            disabled={testConfiguration.isPending}
            onClick={() => testConfiguration.mutate()}
          >
            <Beaker className="size-4" />
            {testConfiguration.isPending
              ? t("caseTypes.test.running")
              : t("caseTypes.test.run")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
