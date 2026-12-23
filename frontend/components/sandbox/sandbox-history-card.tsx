"use client";

import { type UseMutationResult } from "@tanstack/react-query";
import { GitCompareArrows, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import {
  type SandboxComparison,
  type SandboxRun,
} from "@/components/sandbox/sandbox-model";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { intlLocale } from "@/lib/i18n";

export function SandboxHistoryCard({
  runs,
  selected,
  setSelected,
  compareIds,
  toggleCompare,
  run,
  remove,
  comparison,
}: {
  runs: SandboxRun[] | undefined;
  selected: SandboxRun | undefined;
  setSelected: (run: SandboxRun) => void;
  compareIds: string[];
  toggleCompare: (id: string) => void;
  run: boolean;
  remove: UseMutationResult<void, Error, string>;
  comparison: SandboxComparison | undefined;
}) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GitCompareArrows className="h-5 w-5 text-primary" />
          {t("sandbox.history.title")}
        </CardTitle>
        <CardDescription>{t("sandbox.history.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {runs?.map((item) => (
            <div
              key={item.id}
              className={`rounded-xl border p-4 ${
                selected?.id === item.id ? "border-primary bg-primary/5" : ""
              }`}
            >
              <button
                className="w-full text-left"
                onClick={() => setSelected(item)}
              >
                <p className="font-semibold">{item.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("sandbox.history.item", {
                    date: new Date(item.created_at).toLocaleString(locale),
                    completeness: item.result_snapshot.completeness,
                  })}
                </p>
              </button>
              <div className="mt-3 flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={compareIds.includes(item.id)}
                    onChange={() => toggleCompare(item.id)}
                  />
                  {t("sandbox.history.compare")}
                </label>
                {run && (
                  <Button
                    aria-label={t("sandbox.history.delete", {
                      name: item.name,
                    })}
                    size="icon"
                    variant="ghost"
                    onClick={() => remove.mutate(item.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
        {comparison && (
          <div className="mt-5 rounded-xl border bg-background/70 p-4">
            <p className="font-semibold">
              {t("sandbox.history.differences", {
                count: comparison.changes.length,
              })}
            </p>
            <div className="mt-3 space-y-2">
              {comparison.changes.map((change) => (
                <div
                  key={change.key}
                  className="grid gap-2 text-sm sm:grid-cols-3"
                >
                  <strong>{change.key}</strong>
                  <span className="break-words">
                    {t("sandbox.history.before", {
                      value:
                        change.before?.raw_value || t("sandbox.history.absent"),
                    })}
                  </span>
                  <span className="break-words">
                    {t("sandbox.history.after", {
                      value:
                        change.after?.raw_value || t("sandbox.history.absent"),
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
