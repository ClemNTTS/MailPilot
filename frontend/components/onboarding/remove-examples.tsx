"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";

import { apiJson } from "@/app/api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type Removed = {
  removed: { cases: number; emails: number; documents: number };
};

/**
 * Takes the examples away, after saying what goes with them: their cases, their inbox,
 * the procedure and the document templates they came with.
 */
export function RemoveExamples({
  compact = false,
}: {
  /** In a row of actions: the icon alone, named for who cannot see it. */
  compact?: boolean;
}) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      apiJson<Removed>("/api/v1/demo/remove", { method: "POST" }),
    onSuccess: async ({ removed }) => {
      setAsking(false);
      toast.success(
        t("gettingStarted.remove.removed", { count: removed.cases }),
      );
      // The examples were on most screens: cases, inboxes, procedures, the dashboard.
      await queryClient.invalidateQueries();
    },
  });

  return (
    <>
      {compact ? (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive"
          aria-label={t("gettingStarted.remove.action")}
          title={t("gettingStarted.remove.action")}
          onClick={() => setAsking(true)}
        >
          <Trash2 className="size-4" />
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>
          <Trash2 data-icon="inline-start" />
          {t("gettingStarted.remove.action")}
        </Button>
      )}
      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          // Once sent, the removal happens: closing would only hide it.
          if (!open && !remove.isPending) {
            setAsking(false);
            remove.reset();
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("gettingStarted.remove.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("gettingStarted.remove.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.error && (
            <Alert variant="destructive">
              <AlertDescription>{remove.error.message}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Trash2 data-icon="inline-start" />
              )}
              {t("gettingStarted.remove.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
