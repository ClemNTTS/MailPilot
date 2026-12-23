"use client";

import { ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "use-intl";

import type { InstalledType } from "@/components/catalog/catalog-model";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function CatalogInstalledDialog({
  installed,
  onClose,
}: {
  installed: InstalledType | undefined;
  onClose: () => void;
}) {
  const t = useTranslations();

  return (
    <Dialog
      open={Boolean(installed)}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        {installed && (
          <>
            <DialogHeader>
              <DialogTitle>{t("catalog.ready.title")}</DialogTitle>
              <DialogDescription>
                {t("catalog.ready.body", {
                  name: installed.name,
                  version: String(installed.version),
                })}
              </DialogDescription>
            </DialogHeader>
            <Alert className="border-success/30 bg-success/10">
              <CheckCircle2 className="size-4 text-success" />
              <AlertTitle>{t("catalog.ready.successTitle")}</AlertTitle>
              <AlertDescription>
                {t("catalog.ready.successBody")}
              </AlertDescription>
            </Alert>
            <Button asChild>
              <Link href={`/case-types/${installed.id}`}>
                {t("catalog.ready.open")}
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
