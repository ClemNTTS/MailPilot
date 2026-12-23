"use client";

import { CheckCircle2, Pencil, ShieldCheck, XCircle } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { type DiagnosticState, type Mailbox } from "./mailbox-model";
import { type MailboxMutations } from "./use-mailbox-mutations";

export function MailboxDiagnosticDialog({
  diagnostic,
  setDiagnostic,
  test,
  openEdit,
}: {
  diagnostic: DiagnosticState | undefined;
  setDiagnostic: (value: DiagnosticState | undefined) => void;
  test: MailboxMutations["test"];
  openEdit: (mailbox: Mailbox) => void;
}) {
  const t = useTranslations();

  return (
    <Dialog
      open={Boolean(diagnostic)}
      onOpenChange={(open) => !open && setDiagnostic(undefined)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("mailboxes.diagnostic.title")}</DialogTitle>
          <DialogDescription>
            {t("mailboxes.diagnostic.description", {
              name: diagnostic?.mailbox.name ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        {test.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
          </div>
        ) : diagnostic?.checks.length ? (
          <div className="space-y-3">
            {diagnostic.checks.map((check) => (
              <div
                key={check.service}
                className="flex gap-3 rounded-xl border p-4"
              >
                {check.ok ? (
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
                ) : (
                  <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
                )}
                <div>
                  <p className="font-medium">{check.service}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {check.message}
                  </p>
                  {check.suggestion && (
                    <p className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-foreground">
                      {t.rich("mailboxes.diagnostic.suggestion", {
                        strong: (chunks) => <strong>{chunks}</strong>,
                        suggestion: check.suggestion,
                      })}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Alert>
            <AlertDescription>{diagnostic?.message}</AlertDescription>
          </Alert>
        )}
        {test.error && (
          <Alert variant="destructive">
            <AlertDescription>{test.error.message}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          {diagnostic && (
            <>
              <Button
                variant="outline"
                onClick={() => openEdit(diagnostic.mailbox)}
              >
                <Pencil className="size-4" />
                {t("mailboxes.diagnostic.editSettings")}
              </Button>
              <Button
                disabled={test.isPending}
                onClick={() => test.mutate(diagnostic.mailbox)}
              >
                <ShieldCheck className="size-4" />
                {t("mailboxes.diagnostic.retest")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
