"use client";

import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { intlLocale } from "@/lib/i18n";

import { deliveryLabel, eventLabel, moment } from "./connector-utils";
import type { Connector, Delivery, SendResult } from "./types";

type Props = {
  history: Connector | undefined;
  setHistory: (value: Connector | undefined) => void;
  deliveries: UseQueryResult<Delivery[]>;
  retry: UseMutationResult<SendResult, Error, Delivery>;
};

export function ConnectorHistoryDialog({
  history,
  setHistory,
  deliveries,
  retry,
}: Props) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  return (
    <Dialog
      open={Boolean(history)}
      onOpenChange={(open) => !open && setHistory(undefined)}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("integrations.history.title", { name: history?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("integrations.history.description")}
          </DialogDescription>
        </DialogHeader>
        {retry.isError && (
          <Alert variant="destructive">
            <AlertDescription>{retry.error.message}</AlertDescription>
          </Alert>
        )}
        {deliveries.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !deliveries.data?.length ? (
          <p className="text-sm text-muted-foreground">
            {t("integrations.history.empty")}
          </p>
        ) : (
          <div className="max-h-96 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.date")}</TableHead>
                  <TableHead>{t("integrations.history.delivery")}</TableHead>
                  <TableHead>{t("integrations.history.result")}</TableHead>
                  <TableHead>{t("integrations.history.attempts")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.data.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{moment(locale, item.created_at)}</TableCell>
                    <TableCell>
                      <div>
                        {item.is_test
                          ? t("integrations.history.test")
                          : eventLabel(t, item.event_type)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {item.document_filename ?? item.case_reference}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <Badge
                        variant={
                          item.status === "delivered"
                            ? "success"
                            : item.status === "failed"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {item.response_status
                          ? t("integrations.history.resultWithCode", {
                              label: deliveryLabel(t, item.status),
                              code: String(item.response_status),
                            })
                          : deliveryLabel(t, item.status)}
                      </Badge>
                      {item.error && (
                        <div className="mt-1 max-w-sm text-xs text-muted-foreground">
                          {item.error}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{item.attempt_count}</TableCell>
                    <TableCell>
                      {item.can_retry && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retry.isPending}
                          onClick={() => retry.mutate(item)}
                        >
                          {retry.isPending &&
                          retry.variables?.id === item.id ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <RotateCw data-icon="inline-start" />
                          )}
                          {t("integrations.history.retry")}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
