"use client";

import type { Dispatch, SetStateAction } from "react";

import { useTranslations } from "use-intl";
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

import type { CaseType } from "./types";
import type { CaseTypeActions } from "./use-case-type-actions";

export function DeleteDialog({
  deleteDialog,
  setDeleteDialog,
  current,
  editable,
  versions,
  removeType,
}: {
  deleteDialog: boolean;
  setDeleteDialog: Dispatch<SetStateAction<boolean>>;
  current: CaseType;
  editable: boolean;
  versions: { data?: CaseType[] };
  removeType: CaseTypeActions["removeType"];
}) {
  const t = useTranslations();
  return (
    <Dialog open={deleteDialog} onOpenChange={setDeleteDialog}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("caseTypes.deleteDialog.title", { name: current.name })}
          </DialogTitle>
          <DialogDescription>
            {t("caseTypes.deleteDialog.description")}
          </DialogDescription>
        </DialogHeader>
        {removeType.error && (
          <Alert variant="destructive">
            <AlertDescription>{removeType.error.message}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          {editable && (versions.data?.length ?? 0) > 1 && (
            <Button
              variant="outline"
              disabled={removeType.isPending}
              onClick={() => removeType.mutate(false)}
            >
              {t("caseTypes.deleteDialog.draftOnly")}
            </Button>
          )}
          <Button
            variant="destructive"
            disabled={removeType.isPending}
            onClick={() => removeType.mutate(true)}
          >
            {(versions.data?.length ?? 0) > 1
              ? t("caseTypes.deleteDialog.allVersions", {
                  count: versions.data?.length ?? 0,
                })
              : t("caseTypes.deleteDialog.permanent")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
