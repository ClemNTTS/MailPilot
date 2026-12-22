"use client";

import { FileText, Mail, Pencil, UserPen } from "lucide-react";

import { useTranslations } from "use-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { confidenceTone, sourceLabel } from "@/lib/case-labels";
import { cn } from "@/lib/utils";

import type { CaseValue } from "./types";

function sourceIcon(sourceType: string) {
  if (sourceType === "attachment") return FileText;
  if (sourceType === "human") return UserPen;
  return Mail;
}

export function FieldList({
  values,
  selectedKey,
  onSelect,
  onEdit,
}: {
  values: CaseValue[];
  selectedKey?: string;
  onSelect: (field: CaseValue) => void;
  /** Left out for a reader who may not correct a value: no button is shown. */
  onEdit?: (field: CaseValue) => void;
}) {
  const t = useTranslations();
  const filled = values.filter((item) => item.value).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("cases.fields.title")}</CardTitle>
        <CardDescription>
          {t("cases.fields.description", { filled, total: values.length })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col">
          {values.map((item) => {
            const value = item.value;
            const selected = item.key === selectedKey;
            const SourceIcon = sourceIcon(value?.source_type ?? "");
            return (
              <li
                key={item.field_id}
                className={cn(
                  "-mx-2 flex items-start gap-2 rounded-lg border-b px-2 py-3 last:border-b-0",
                  selected && "bg-accent",
                )}
              >
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={t("cases.fields.showEvidence", {
                    label: item.label,
                  })}
                  onClick={() => onSelect(item)}
                  className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {item.label}
                    {item.required && !value && (
                      <Badge variant="warning">{t("common.required")}</Badge>
                    )}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 block break-words text-sm font-medium",
                      !value && "font-normal text-muted-foreground italic",
                    )}
                  >
                    {value?.display_value || t("cases.fields.empty")}
                  </span>
                  {value && (
                    <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {value.status === "invalid" && (
                        <Badge variant="destructive">
                          {t("cases.fields.invalidFormat")}
                        </Badge>
                      )}
                      <Badge
                        variant={confidenceTone(value.confidence)}
                        title={t("cases.fields.readingHint")}
                      >
                        {t("cases.fields.reading", {
                          percent: Math.round(value.confidence * 100),
                        })}
                      </Badge>
                      <span className="inline-flex items-center gap-1">
                        <SourceIcon className="size-3.5" />
                        {sourceLabel(t, value.source_type)}
                        {value.source_page
                          ? ` · ${t("cases.fields.page", { page: value.source_page })}`
                          : ""}
                      </span>
                      {value.manually_corrected && (
                        <span>· {t("cases.fields.corrected")}</span>
                      )}
                    </span>
                  )}
                </button>
                {onEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onEdit(item)}
                    aria-label={
                      value
                        ? t("cases.fields.correctField", { label: item.label })
                        : t("cases.fields.fillField", { label: item.label })
                    }
                  >
                    <Pencil data-icon="inline-start" />
                    {value ? t("cases.fields.correct") : t("cases.fields.fill")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
