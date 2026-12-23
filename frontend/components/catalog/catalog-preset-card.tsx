"use client";

import {
  ArrowRight,
  CheckCircle2,
  Download,
  LibraryBig,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "use-intl";

import type { Preset } from "@/components/catalog/catalog-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function CatalogPresetCard({
  preset,
  manage,
  pendingKey,
  installPending,
  updatePending,
  onPreview,
  onInstall,
  onUpdate,
}: {
  preset: Preset;
  manage: boolean;
  pendingKey: string | undefined;
  installPending: boolean;
  updatePending: boolean;
  onPreview: () => void;
  onInstall: () => void;
  onUpdate: () => void;
}) {
  const t = useTranslations();

  return (
    <Card className="flex min-w-0 flex-col">
      <CardHeader>
        <div className="mb-2 flex items-start justify-between gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <LibraryBig className="size-5" />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {preset.installed && (
              <Badge className="bg-success/10 text-success hover:bg-success/10">
                {t("catalog.installed")}
              </Badge>
            )}
            {preset.update_available && (
              <Badge
                className="bg-warning/10 text-warning hover:bg-warning/10"
                title={t("catalog.updateHint")}
              >
                {t("catalog.updateAvailable")}
              </Badge>
            )}
          </div>
        </div>
        <CardTitle>{preset.name}</CardTitle>
        <CardDescription>{preset.summary}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <div className="mb-5 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted/60 p-2">
            <strong className="block text-lg">{preset.fields.length}</strong>
            <span className="text-[11px] text-muted-foreground">
              {t("catalog.stats.fields", {
                count: preset.fields.length,
              })}
            </span>
          </div>
          <div className="rounded-lg bg-muted/60 p-2">
            <strong className="block text-lg">
              {preset.expected_documents.length}
            </strong>
            <span className="text-[11px] text-muted-foreground">
              {t("catalog.stats.documents", {
                count: preset.expected_documents.length,
              })}
            </span>
          </div>
          <div className="rounded-lg bg-muted/60 p-2">
            <strong className="block text-lg">{preset.demo.length}</strong>
            <span className="text-[11px] text-muted-foreground">
              {t("catalog.stats.scenarios", {
                count: preset.demo.length,
              })}
            </span>
          </div>
        </div>
        <ul className="mb-5 space-y-2 text-sm text-muted-foreground">
          <li className="flex gap-2">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
            {t("catalog.includedProcedure")}
          </li>
          <li className="flex gap-2">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
            {t("catalog.includedReplies")}
          </li>
        </ul>
        <div className="mt-auto flex flex-wrap gap-2">
          <Button variant="outline" onClick={onPreview}>
            {t("catalog.preview")}
          </Button>
          {!preset.installed ? (
            manage && (
              <Button disabled={installPending} onClick={onInstall}>
                <Download className="size-4" />
                {pendingKey === preset.key
                  ? t("catalog.installing")
                  : t("catalog.install")}
              </Button>
            )
          ) : (
            <>
              <Button asChild>
                <Link href={`/case-types/${preset.installed_case_type_id}`}>
                  {manage ? t("common.edit") : t("catalog.view")}
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
              {manage && preset.update_available && (
                <Button
                  aria-label={t("catalog.updateLabel", {
                    name: preset.name,
                  })}
                  disabled={updatePending}
                  variant="outline"
                  onClick={onUpdate}
                >
                  <RefreshCw className="size-4" />
                  {pendingKey === preset.key && updatePending
                    ? t("catalog.updating")
                    : t("catalog.update")}
                </Button>
              )}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
