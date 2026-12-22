"use client";

import { useTranslations } from "use-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { SendResult } from "./types";

type Tested = { name: string; result: SendResult };
type Props = {
  tested: Tested | undefined;
  setTested: (value: Tested | undefined) => void;
};

export function ConnectorTestDialog({ tested, setTested }: Props) {
  const t = useTranslations();
  return (
    <Dialog
      open={Boolean(tested)}
      onOpenChange={(open) => !open && setTested(undefined)}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("integrations.test.title", { name: tested?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("integrations.test.description")}
          </DialogDescription>
        </DialogHeader>
        {tested && (
          <div className="flex flex-col gap-3">
            <Alert
              variant={
                tested.result.status === "delivered" ? "default" : "destructive"
              }
            >
              <AlertTitle>
                {tested.result.response_status
                  ? t(
                      tested.result.status === "delivered"
                        ? "integrations.test.deliveredCode"
                        : "integrations.test.failedCode",
                      { code: String(tested.result.response_status) },
                    )
                  : t(
                      tested.result.status === "delivered"
                        ? "integrations.test.delivered"
                        : "integrations.test.failed",
                    )}
              </AlertTitle>
              {tested.result.error && (
                <AlertDescription>{tested.result.error}</AlertDescription>
              )}
            </Alert>
            {tested.result.response_excerpt && (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">
                  {t("integrations.test.response")}
                </span>
                <pre className="max-h-40 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                  {tested.result.response_excerpt}
                </pre>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
