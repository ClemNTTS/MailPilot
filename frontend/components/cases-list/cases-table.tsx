"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  CircleCheck,
  Clock,
  SearchX,
} from "lucide-react";
import { type Dispatch, type SetStateAction } from "react";
import { useTranslations } from "use-intl";

import {
  type Case,
  type Filters,
  type Page,
  riskLevelLabel,
  riskTone,
} from "@/components/cases-list/cases-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { statusLabel, statusTone } from "@/lib/case-status";

export function CasesTable({
  cases,
  result,
  filters,
  sortBy,
  receivedFormat,
  finishedHidden,
  hiddenNotice,
  showFinished,
  activeFilters,
  reset,
  page,
  setPage,
  pages,
  total,
}: {
  cases: { isPending: boolean };
  result: Page<Case> | undefined;
  filters: Filters;
  sortBy: (column: string) => void;
  receivedFormat: Intl.DateTimeFormat;
  finishedHidden: number;
  hiddenNotice: string;
  showFinished: () => void;
  activeFilters: number;
  reset: () => void;
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  pages: number;
  total: number;
}) {
  const t = useTranslations();

  function SortableHead({
    column,
    children,
  }: {
    column: string;
    children: React.ReactNode;
  }) {
    const active = filters.sort_by === column;
    const Icon = !active
      ? ChevronsUpDown
      : filters.sort_direction === "asc"
        ? ArrowUp
        : ArrowDown;
    return (
      <TableHead
        aria-sort={
          active
            ? filters.sort_direction === "asc"
              ? "ascending"
              : "descending"
            : "none"
        }
      >
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2.5"
          onClick={() => sortBy(column)}
        >
          {children}
          <Icon data-icon="inline-end" />
        </Button>
      </TableHead>
    );
  }

  return (
    <Card className="gap-0 overflow-hidden py-0">
      {cases.isPending ? (
        <div className="flex flex-col gap-2 p-4">
          {[0, 1, 2, 3, 4].map((item) => (
            <Skeleton key={item} className="h-10" />
          ))}
        </div>
      ) : result?.items.length ? (
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <SortableHead column="external_reference">
                {t("cases.list.columns.reference")}
              </SortableHead>
              <TableHead>{t("cases.list.columns.case")}</TableHead>
              <SortableHead column="status">{t("common.status")}</SortableHead>
              <SortableHead column="completeness_score">
                {t("cases.completeness")}
              </SortableHead>
              <SortableHead column="risk_level">
                {t("cases.list.risk")}
              </SortableHead>
              <SortableHead column="received_at">
                {t("cases.list.columns.received")}
              </SortableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link
                    className="font-mono text-[13px] font-medium text-primary hover:underline"
                    href={`/cases/${item.id}`}
                  >
                    {item.external_reference}
                  </Link>
                </TableCell>
                <TableCell className="max-w-sm">
                  <p className="truncate font-medium">{item.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {item.sender_email}
                  </p>
                </TableCell>
                <TableCell>
                  <Badge variant={statusTone(item.status)}>
                    {statusLabel(t, item.status)}
                  </Badge>
                  {item.retry_scheduled && (
                    <p
                      className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"
                      title={t("cases.list.retryHint")}
                    >
                      <Clock className="size-3" />
                      {t("labels.runStatus.waiting")}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex w-32 items-center gap-2">
                    <Progress
                      value={Math.max(
                        0,
                        Math.min(item.completeness_score, 100),
                      )}
                      aria-label={t("cases.completeness")}
                    />
                    <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">
                      {t("cases.percent", {
                        value: Math.round(item.completeness_score),
                      })}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={riskTone(item.risk_level)}>
                    {riskLevelLabel(t, item.risk_level)}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {item.received_at
                    ? receivedFormat.format(new Date(item.received_at))
                    : "—"}
                </TableCell>
                <TableCell>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/cases/${item.id}`}>{t("common.open")}</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {finishedHidden > 0 ? <CircleCheck /> : <SearchX />}
            </EmptyMedia>
            <EmptyTitle>
              {finishedHidden > 0
                ? t("cases.list.empty.noneOpen")
                : t("cases.list.empty.noneFound")}
            </EmptyTitle>
            <EmptyDescription>
              {finishedHidden > 0
                ? hiddenNotice
                : t("cases.list.empty.changeFilters")}
            </EmptyDescription>
          </EmptyHeader>
          {(finishedHidden > 0 || activeFilters > 0) && (
            <EmptyContent>
              {finishedHidden > 0 && (
                <Button onClick={showFinished}>
                  {t("cases.list.showFinished")}
                </Button>
              )}
              {activeFilters > 0 && (
                <Button variant="outline" onClick={reset}>
                  {t("cases.list.empty.resetFilters")}
                </Button>
              )}
            </EmptyContent>
          )}
        </Empty>
      )}
      <div className="flex items-center justify-between gap-4 border-t px-4 py-3">
        <p className="text-sm text-muted-foreground">
          {t("cases.list.pagination", {
            page: result?.page || page,
            pages,
            total,
          })}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((current) => current - 1)}
          >
            {t("common.previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage((current) => current + 1)}
          >
            {t("common.next")}
          </Button>
        </div>
      </div>
    </Card>
  );
}
