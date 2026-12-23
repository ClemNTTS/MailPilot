"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LibraryBig, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { api, apiList } from "../api";
import { CatalogInstalledDialog } from "@/components/catalog/catalog-installed-dialog";
import type { InstalledType, Preset } from "@/components/catalog/catalog-model";
import { CatalogPresetCard } from "@/components/catalog/catalog-preset-card";
import { CatalogPreviewDialog } from "@/components/catalog/catalog-preview-dialog";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";

export default function CatalogPage() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const manage = useCan()("case_types.manage");
  const [selected, setSelected] = useState<Preset>();
  const [installed, setInstalled] = useState<InstalledType>();
  const catalog = useQuery({
    queryKey: ["case-type-catalog"],
    // CONTRACT: GET /api/v1/case-type-catalog — fields[] and template are free dicts; the screen reads fields[].key/label/field_type/required/allowed_document_types and template.name/title/lines
    queryFn: () => apiList<Preset>("/api/v1/case-type-catalog"),
  });
  const install = useMutation({
    mutationFn: (key: string) =>
      api.post("/api/v1/case-type-catalog/{preset_key}/install", {
        path: { preset_key: key },
      }),
    onSuccess: async (item) => {
      setInstalled(item);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["case-type-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["case-types"] }),
      ]);
    },
  });
  const update = useMutation({
    mutationFn: (key: string) =>
      api.post("/api/v1/case-type-catalog/{preset_key}/update", {
        path: { preset_key: key },
      }),
    onSuccess: async (item) => {
      setInstalled(item);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["case-type-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["case-types"] }),
      ]);
    },
  });
  const pendingKey = install.variables || update.variables;

  return (
    <main>
      <PageHeader
        eyebrow={t("catalog.eyebrow")}
        title={t("catalog.title")}
        description={
          manage ? t("catalog.descriptionManage") : t("catalog.descriptionView")
        }
      />

      <Alert className="mb-6 border-primary/30 bg-primary/10">
        <ShieldCheck className="h-4 w-4 text-primary" />
        <AlertTitle>{t("catalog.safeTitle")}</AlertTitle>
        <AlertDescription>{t("catalog.safeBody")}</AlertDescription>
      </Alert>

      {catalog.isLoading && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-72 animate-pulse rounded-2xl border bg-muted/40"
            />
          ))}
        </div>
      )}
      {catalog.error && (
        <Alert variant="destructive">
          <AlertTitle>{t("catalog.unavailable")}</AlertTitle>
          <AlertDescription>{catalog.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {catalog.data?.map((preset) => (
          <CatalogPresetCard
            key={preset.key}
            preset={preset}
            manage={manage}
            pendingKey={pendingKey}
            installPending={install.isPending}
            updatePending={update.isPending}
            onPreview={() => setSelected(preset)}
            onInstall={() => install.mutate(preset.key)}
            onUpdate={() => update.mutate(preset.key)}
          />
        ))}
      </div>

      {catalog.data?.length === 0 && (
        <Card>
          <CardContent className="grid min-h-56 place-items-center text-center">
            <div>
              <LibraryBig className="mx-auto mb-3 size-9 text-muted-foreground" />
              <p className="font-semibold">{t("catalog.emptyTitle")}</p>
              <p className="text-sm text-muted-foreground">
                {t("catalog.emptyBody")}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <CatalogPreviewDialog
        selected={selected}
        manage={manage}
        installPending={install.isPending}
        onClose={() => setSelected(undefined)}
        onInstall={(key) => install.mutate(key)}
      />

      <CatalogInstalledDialog
        installed={installed}
        onClose={() => setInstalled(undefined)}
      />
    </main>
  );
}
