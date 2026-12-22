"use client";

import { useTranslations } from "use-intl";
import { validationLabel } from "@/lib/case-labels";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

import type { EmailPreview } from "./types";

export function EmailPreviewResult({ preview }: { preview: EmailPreview }) {
  const t = useTranslations();
  return (
    <div className="space-y-4">
      {preview.prompt_injection_detected && (
        <Alert variant="destructive">
          <AlertTitle>{t("caseTypes.preview.injectionTitle")}</AlertTitle>
          <AlertDescription>
            {t("caseTypes.preview.injectionDescription")}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.subject")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.subject || t("caseTypes.preview.noSubject")}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.sender")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.sender || t("caseTypes.preview.unknownSender")}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.extraction")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.metrics.provider
              ? t("caseTypes.preview.extractionBy", {
                  provider: preview.metrics.provider,
                  tokens: preview.metrics.tokens || 0,
                })
              : t("caseTypes.preview.extractionOff", {
                  tokens: preview.metrics.tokens || 0,
                })}
          </p>
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">
          {t("caseTypes.preview.values")}
        </h4>
        <div className="space-y-2">
          {preview.values.map((value) => {
            const source =
              value.source?.filename ||
              value.source?.type ||
              t("caseTypes.preview.noSource");
            return (
              <div
                key={value.key}
                className="flex flex-col gap-2 rounded-lg border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium">{value.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {value.source?.excerpt
                      ? t("caseTypes.preview.sourceExcerpt", {
                          source,
                          excerpt: value.source.excerpt,
                        })
                      : source}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="text-sm">
                    {value.found
                      ? String(
                          value.raw_value ||
                            t("caseTypes.preview.structuredValue"),
                        )
                      : t("caseTypes.preview.notFound")}
                  </p>
                  <Badge
                    variant={
                      value.result === "pass"
                        ? "success"
                        : value.result === "human_review"
                          ? "warning"
                          : "secondary"
                    }
                  >
                    {t("caseTypes.preview.confidence", {
                      result: validationLabel(t, value.result).label,
                      percent: Math.round(value.confidence * 100),
                    })}
                  </Badge>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">
          {t("caseTypes.preview.attachments")}
        </h4>
        <div className="flex flex-wrap gap-2">
          {preview.attachments.map((attachment) => (
            <Badge
              key={attachment.filename}
              variant={
                attachment.status === "accepted" ? "success" : "destructive"
              }
            >
              {attachment.filename} · {attachment.status}
              {attachment.security_reason
                ? ` (${attachment.security_reason})`
                : ""}
            </Badge>
          ))}
          {!preview.attachments.length && (
            <span className="text-sm text-muted-foreground">
              {t("caseTypes.preview.noAttachments")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
