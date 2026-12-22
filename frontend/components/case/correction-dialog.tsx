"use client";

import type { Dispatch, SetStateAction } from "react";
import { CircleAlert, Pencil } from "lucide-react";
import { useTranslations } from "use-intl";

import type { CaseValue } from "@/components/case/types";
import type { CaseMutations } from "@/components/case/use-case-detail";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function CorrectionDialog({
  editing,
  setEditing,
  draft,
  setDraft,
  comment,
  setComment,
  correct,
}: {
  editing: CaseValue | undefined;
  setEditing: Dispatch<SetStateAction<CaseValue | undefined>>;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  comment: string;
  setComment: Dispatch<SetStateAction<string>>;
  correct: CaseMutations["correct"];
}) {
  const t = useTranslations();
  return (
    <Dialog
      open={Boolean(editing)}
      onOpenChange={(open) => !open && setEditing(undefined)}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing?.value
              ? t("cases.detail.correction.titleCorrect", {
                  label: editing.label,
                })
              : t("cases.detail.correction.titleFill", {
                  label: editing?.label ?? "",
                })}
          </DialogTitle>
          <DialogDescription>
            {t("cases.detail.correction.description")}
          </DialogDescription>
        </DialogHeader>
        {correct.error && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertDescription>{correct.error.message}</AlertDescription>
          </Alert>
        )}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="correction-value">
              {t("cases.detail.correction.value")}
            </FieldLabel>
            <Input
              id="correction-value"
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="correction-comment">
              {t("cases.detail.correction.justification")}
            </FieldLabel>
            <Textarea
              id="correction-comment"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={
              correct.isPending || !draft.trim() || comment.trim().length < 3
            }
            onClick={() => correct.mutate()}
          >
            <Pencil data-icon="inline-start" />
            {t("cases.detail.correction.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
