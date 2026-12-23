"use client";

import Link from "next/link";
import { useTranslations } from "use-intl";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { statusLabel } from "@/lib/case-status";

function percent(part: number, whole: number): number {
  return whole ? Math.round((100 * part) / whole) : 0;
}

export function StatusesCard({
  largestStatus,
  loading,
  statuses,
  total,
}: {
  largestStatus: number;
  loading: boolean;
  statuses: Array<[string, number]>;
  total: number;
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dashboard.statuses.title")}</CardTitle>
        <CardDescription>{t("dashboard.statuses.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-56 w-full" />
        ) : statuses.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("dashboard.statuses.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {statuses.map(([status, count]) => (
              <li key={status}>
                <Link
                  href={`/cases?status=${status}`}
                  className="group flex flex-col gap-1.5"
                >
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="group-hover:underline">
                      {statusLabel(t, status)}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {t("dashboard.statuses.share", {
                        count,
                        percent: percent(count, total),
                      })}
                    </span>
                  </span>
                  <span className="block h-2 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-chart-1"
                      style={{
                        width: `${percent(count, largestStatus)}%`,
                      }}
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
