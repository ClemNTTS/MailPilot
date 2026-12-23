"use client";

import {
  CheckCircle2,
  CopyPlus,
  Download,
  FileText,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "use-intl";

import {
  fieldTypeLabel,
  type Preset,
} from "@/components/catalog/catalog-model";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function CatalogPreviewDialog({
  selected,
  manage,
  installPending,
  onClose,
  onInstall,
}: {
  selected: Preset | undefined;
  manage: boolean;
  installPending: boolean;
  onClose: () => void;
  onInstall: (key: string) => void;
}) {
  const t = useTranslations();

  return (
    <Dialog
      open={Boolean(selected)}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className="sm:max-w-3xl">
        {selected && (
          <>
            <DialogHeader>
              <DialogTitle>{selected.name}</DialogTitle>
              <DialogDescription>{selected.summary}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-5 lg:grid-cols-2">
              <section>
                <h3 className="mb-3 flex items-center gap-2 font-semibold">
                  <Sparkles className="size-4 text-primary" />
                  {t("catalog.details.fields")}
                </h3>
                <div className="space-y-2">
                  {selected.fields.map((field) => (
                    <div key={field.key} className="rounded-xl border p-3">
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong className="text-sm">{field.label}</strong>
                        <Badge variant="outline">
                          {t("catalog.details.fieldBadge", {
                            type: fieldTypeLabel(t, field.field_type),
                            required: String(field.required),
                          })}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="space-y-5">
                <div>
                  <h3 className="mb-2 font-semibold">
                    {t("catalog.details.documents")}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {selected.expected_documents.map((document) => (
                      <Badge key={document} variant="secondary">
                        <FileText className="mr-1 size-3" />
                        {document}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 font-semibold">
                    {t("catalog.details.checkpoints")}
                  </h3>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    {selected.coherence_rules.map((rule) => (
                      <li key={rule} className="flex gap-2">
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                        {rule}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 font-semibold">
                    {t("catalog.details.scenarios")}
                  </h3>
                  <ul className="list-inside list-disc text-sm text-muted-foreground">
                    {selected.demo.map((scenario) => (
                      <li key={scenario}>{scenario}</li>
                    ))}
                  </ul>
                </div>
                <Alert>
                  <CopyPlus className="size-4" />
                  <AlertTitle>{selected.template?.name}</AlertTitle>
                  <AlertDescription>
                    {t("catalog.details.templateNote")}
                  </AlertDescription>
                </Alert>
              </section>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                aria-label={t("catalog.details.closeLabel")}
                variant="outline"
                onClick={() => onClose()}
              >
                {t("common.close")}
              </Button>
              {manage && !selected.installed && (
                <Button
                  disabled={installPending}
                  onClick={() => onInstall(selected.key)}
                >
                  <Download className="size-4" />
                  {t("catalog.details.installDraft")}
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
