"use client";

import { Save } from "lucide-react";

import { useTranslations } from "use-intl";
import { FieldForm } from "@/components/case-type/field-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { Field } from "./types";
import type { FieldEditor } from "./use-field-editor";

export function FieldDialog({
  fields,
  editor,
}: {
  fields: { data?: Field[] };
  editor: FieldEditor;
}) {
  const t = useTranslations();
  const {
    fieldDialog,
    setFieldDialog,
    editingId,
    draft,
    setDraft,
    rulesText,
    setRulesText,
    reusedFrom,
    formSeed,
    saveField,
    optimize,
  } = editor;
  return (
    <Dialog open={fieldDialog} onOpenChange={setFieldDialog}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {editingId
              ? t("caseTypes.fieldDialog.editTitle")
              : t("caseTypes.fields.add")}
          </DialogTitle>
          <DialogDescription>
            {t("caseTypes.fieldDialog.description")}
          </DialogDescription>
        </DialogHeader>
        {saveField.error && (
          <Alert variant="destructive">
            <AlertDescription>{saveField.error.message}</AlertDescription>
          </Alert>
        )}
        {reusedFrom && (
          <Alert>
            <AlertDescription>
              {t("caseTypes.fieldDialog.reusedFrom", { origin: reusedFrom })}
            </AlertDescription>
          </Alert>
        )}
        <FieldForm
          key={`${editingId ?? "new"}-${formSeed}`}
          keyLocked={Boolean(reusedFrom)}
          otherFields={(fields.data ?? [])
            .filter((item) => item.id !== editingId)
            .map((item) => ({ key: item.key, label: item.label }))}
          draft={draft}
          setDraft={setDraft}
          rulesText={rulesText}
          setRulesText={setRulesText}
          editing={Boolean(editingId)}
          takenKeys={(fields.data ?? []).map((item) => item.key)}
          improving={optimize.isPending}
          onImprove={() => optimize.mutate()}
        />
        {optimize.error && (
          <Alert>
            <AlertDescription>{optimize.error.message}</AlertDescription>
          </Alert>
        )}
        {optimize.data?.engine && (
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.fieldDialog.rephrasedBy", {
              engine: optimize.data.engine,
            })}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={saveField.isPending}
            onClick={() => saveField.mutate()}
          >
            <Save className="size-4" />
            {saveField.isPending
              ? t("caseTypes.fieldDialog.saving")
              : t("caseTypes.fieldDialog.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
