"use client";

import { BookOpen, RefreshCw, Trash2 } from "lucide-react";
import { useTranslations } from "use-intl";

import {
  documentStatus,
  isDocumentStatus,
  securityKey,
  type Procedure,
} from "@/components/procedures/procedure-model";
import type { useCan } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

export function ProcedureListCard({
  procedures,
  manage,
  can,
  setSelected,
  reindex,
  remove,
}: {
  procedures: { isPending: boolean; data?: Procedure[] };
  manage: boolean;
  can: ReturnType<typeof useCan>;
  setSelected: (procedure: Procedure) => void;
  reindex: { isPending: boolean; mutate: (id: string) => void };
  remove: { mutate: (id: string) => void };
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("procedures.list.title")}</CardTitle>
        <CardDescription>{t("procedures.list.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {procedures.isPending ? (
          [0, 1].map((item) => (
            <Skeleton key={item} className="h-16 rounded-xl" />
          ))
        ) : procedures.data?.filter((item) => item.status !== "deleted")
            .length ? (
          procedures.data
            .filter((item) => item.status !== "deleted")
            .map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex gap-3">
                  <BookOpen className="mt-1 size-5 text-primary" />
                  <div>
                    <p className="font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.version
                        ? t("procedures.list.file", {
                            filename: item.filename,
                            version: item.version,
                          })
                        : item.filename}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge
                    variant={
                      isDocumentStatus(item.status)
                        ? documentStatus[item.status]
                        : "secondary"
                    }
                  >
                    {t(
                      `procedures.status.${isDocumentStatus(item.status) ? item.status : "received"}`,
                    )}
                  </Badge>
                  <Badge
                    variant={
                      item.security_status === "infected"
                        ? "destructive"
                        : "outline"
                    }
                    title={item.security_detail ?? undefined}
                  >
                    {t(
                      `procedures.security.${securityKey(item.security_status)}`,
                    )}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelected(item)}
                  >
                    {t("procedures.list.passages")}
                  </Button>
                  {manage && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        ["indexing", "queued"].includes(item.status) ||
                        reindex.isPending
                      }
                      onClick={() => reindex.mutate(item.id)}
                    >
                      <RefreshCw data-icon="inline-start" />
                      {t("procedures.list.reread")}
                    </Button>
                  )}
                  {can("procedures.delete") && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="text-destructive"
                      aria-label={t("procedures.list.removeLabel", {
                        name: item.name,
                      })}
                      onClick={() =>
                        confirm(t("procedures.list.removeConfirm")) &&
                        remove.mutate(item.id)
                      }
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </div>
            ))
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpen />
              </EmptyMedia>
              <EmptyTitle>{t("procedures.list.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("procedures.list.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  );
}
