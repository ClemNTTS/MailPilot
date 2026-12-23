"use client";

import { Save } from "lucide-react";
import { useTranslations } from "use-intl";

import { type useCan } from "@/components/session";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

export function SaveViewDialog({
  saveDialog,
  setSaveDialog,
  viewName,
  setViewName,
  shareView,
  setShareView,
  can,
  saveView,
}: {
  saveDialog: boolean;
  setSaveDialog: (open: boolean) => void;
  viewName: string;
  setViewName: (value: string) => void;
  shareView: boolean;
  setShareView: (checked: boolean) => void;
  can: ReturnType<typeof useCan>;
  saveView: { isPending: boolean; mutate: () => void };
}) {
  const t = useTranslations();

  return (
    <Dialog open={saveDialog} onOpenChange={setSaveDialog}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("cases.list.saveDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("cases.list.saveDialog.description")}
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="view-name">
            {t("cases.list.saveDialog.name")}
          </FieldLabel>
          <Input
            id="view-name"
            autoFocus
            value={viewName}
            onChange={(event) => setViewName(event.target.value)}
            placeholder={t("cases.list.saveDialog.namePlaceholder")}
          />
        </Field>
        {can("views.share") && (
          <Field orientation="horizontal" className="rounded-xl border p-4">
            <FieldContent>
              <FieldLabel htmlFor="view-shared">
                {t("cases.list.saveDialog.share")}
              </FieldLabel>
              <FieldDescription>
                {t("cases.list.saveDialog.shareDescription")}
              </FieldDescription>
            </FieldContent>
            <Switch
              id="view-shared"
              checked={shareView}
              onCheckedChange={setShareView}
            />
          </Field>
        )}
        <DialogFooter>
          <Button
            disabled={viewName.trim().length < 2 || saveView.isPending}
            onClick={() => saveView.mutate()}
          >
            <Save data-icon="inline-start" />
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
