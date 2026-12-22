"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  ArrowRight,
  CircleAlert,
  FileCheck2,
  FileStack,
  Hourglass,
  Inbox,
  Sparkles,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { apiJson } from "../api";
import { useCan } from "@/components/session";
import { GettingStarted } from "@/components/onboarding/getting-started";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkSummary } from "@/components/work/use-work";
import { groupCounts, groupHref, groupShares } from "@/lib/case-groups";
import { statusLabel } from "@/lib/case-status";
import { intlLocale } from "@/lib/i18n";
import { canSeeWork, workTotal } from "@/lib/work";

type Metrics = {
  activity?: Array<{ date: string; received: number; settled: number }>;
  by_status: Record<string, number>;
  total: number;
  human_review_rate: number;
  pipeline: {
    executions: number;
    failed_executions: number;
    steps: number;
    failed_steps: number;
    error_rate: number;
    average_latency_ms: number;
    extraction_success_rate: number;
  };
  /** Null for whoever does not manage the settings: the cost of the engine is theirs. */
  ai: { tokens: number } | null;
  files: { count: number; bytes: number; quarantined: number };
  reviews: { total: number; open: number };
  mailboxes: Array<{
    id: string;
    name: string;
    status: string;
    send_only?: boolean;
    last_sync_at?: string;
    last_uid_processed?: number;
  }>;
};

const mailboxTones = {
  connected: "success",
  failed: "destructive",
  pending: "warning",
} as const;

function isKnownMailboxStatus(
  status: string,
): status is keyof typeof mailboxTones {
  return status in mailboxTones;
}

function percent(part: number, whole: number): number {
  return whole ? Math.round((100 * part) / whole) : 0;
}

function Kpi({
  label,
  value,
  detail,
  icon: Icon,
  loading,
  href,
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
  href?: string;
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon className="size-4" />
          {label}
        </CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">
          {loading ? <Skeleton className="h-9 w-20" /> : value}
        </CardTitle>
        {href && (
          <CardAction>
            <Button asChild variant="ghost" size="icon-sm">
              <Link href={href} aria-label={t("dashboard.kpi.open", { label })}>
                <ArrowRight />
              </Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">
        {detail}
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-sm text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export default function Dashboard() {
  const query = useQuery({
    queryKey: ["metrics"],
    queryFn: () => apiJson<Metrics>("/api/v1/metrics"),
    refetchInterval: 30_000,
  });
  const can = useCan();
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const { number, dayLabel, dayLong } = useMemo(
    () => ({
      number: new Intl.NumberFormat(locale),
      dayLabel: new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
      }),
      dayLong: new Intl.DateTimeFormat(locale, {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
    }),
    [locale],
  );
  const activityConfig = useMemo(
    () =>
      ({
        received: {
          label: t("dashboard.activity.series"),
          color: "var(--chart-1)",
        },
      }) satisfies ChartConfig,
    [t],
  );
  const openWork = workTotal(useWorkSummary().data);
  const data = query.data;
  const loading = query.isLoading;
  const total = data?.total ?? 0;
  // The three cards after "Dossiers reçus" split every case: their shares add up to 100 %.
  const byStatus = data?.by_status ?? {};
  const counts = groupCounts(byStatus);
  const shares = groupShares(counts);
  const awaitingSender =
    (byStatus.incomplete ?? 0) + (byStatus.warning_sent ?? 0);
  const inProgress = counts.waiting - awaitingSender;
  const decided = (byStatus.approved ?? 0) + (byStatus.rejected ?? 0);
  const activity = data?.activity ?? [];
  const receivedOverPeriod = activity.reduce(
    (sum, day) => sum + day.received,
    0,
  );
  const statuses = Object.entries(data?.by_status ?? {}).sort(
    (left, right) => right[1] - left[1],
  );
  const largestStatus = statuses[0]?.[1] ?? 0;

  return (
    <>
      <PageHeader
        title={t("dashboard.title")}
        description={t("dashboard.description")}
        actions={
          <>
            {canSeeWork(can) && (
              <Button asChild>
                <Link href="/work">
                  {t("dashboard.actions.work")}
                  {openWork > 0 && (
                    <Badge variant="secondary">{openWork}</Badge>
                  )}
                </Link>
              </Button>
            )}
            {can("cases.view") && (
              <Button asChild variant="outline">
                <Link href="/cases">
                  {t("dashboard.actions.cases")}
                  <ArrowRight data-icon="inline-end" />
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="mb-5 empty:hidden">
        <GettingStarted />
      </div>
      {query.isError && (
        <Alert variant="destructive" className="mb-5">
          <CircleAlert />
          <AlertTitle>{t("dashboard.error.title")}</AlertTitle>
          <AlertDescription>
            {query.error instanceof Error
              ? query.error.message
              : t("dashboard.error.retry")}
          </AlertDescription>
        </Alert>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label={t("dashboard.kpi.received.label")}
          value={number.format(total)}
          detail={t("dashboard.kpi.received.detail")}
          icon={FileStack}
          loading={loading}
          href="/cases?scope=all"
        />
        <Kpi
          label={t("dashboard.kpi.toReview.label")}
          value={number.format(counts.to_review)}
          detail={t("dashboard.kpi.toReview.detail", {
            share: shares.to_review,
          })}
          icon={FileCheck2}
          loading={loading}
          href={groupHref("to_review")}
        />
        <Kpi
          label={t("dashboard.kpi.waiting.label")}
          value={number.format(counts.waiting)}
          detail={t("dashboard.kpi.waiting.detail", {
            share: shares.waiting,
            awaitingSender,
            inProgress: Math.max(0, inProgress),
          })}
          icon={Hourglass}
          loading={loading}
          href={groupHref("waiting")}
        />
        <Kpi
          label={t("dashboard.kpi.finished.label")}
          value={number.format(counts.finished)}
          detail={t("dashboard.kpi.finished.detail", {
            share: shares.finished,
            complete: counts.finished - decided,
            decided,
          })}
          icon={Sparkles}
          loading={loading}
          href={groupHref("finished")}
        />
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>{t("dashboard.activity.title")}</CardTitle>
            <CardDescription>
              {t("dashboard.activity.description", {
                received: receivedOverPeriod,
                days: activity.length || 14,
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-56 w-full" />
            ) : receivedOverPeriod === 0 ? (
              <Empty className="h-56">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Inbox />
                  </EmptyMedia>
                  <EmptyTitle>{t("dashboard.activity.emptyTitle")}</EmptyTitle>
                  <EmptyDescription>
                    {t("dashboard.activity.emptyDescription")}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ChartContainer config={activityConfig} className="h-56 w-full">
                <BarChart
                  accessibilityLayer
                  data={activity}
                  margin={{ left: 0, right: 8, top: 8 }}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={24}
                    tickFormatter={(value: string) =>
                      dayLabel.format(new Date(value))
                    }
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={28}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(value) =>
                          dayLong.format(new Date(String(value)))
                        }
                      />
                    }
                  />
                  <Bar
                    dataKey="received"
                    fill="var(--color-received)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.statuses.title")}</CardTitle>
            <CardDescription>
              {t("dashboard.statuses.description")}
            </CardDescription>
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
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.pipeline.title")}</CardTitle>
            <CardDescription>
              {t("dashboard.pipeline.description", {
                executions: data?.pipeline.executions ?? 0,
                steps: data?.pipeline.steps ?? 0,
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl>
              <Stat
                label={t("dashboard.pipeline.extractionSuccess")}
                value={t("dashboard.units.percent", {
                  value: data?.pipeline.extraction_success_rate ?? 0,
                })}
              />
              <Stat
                label={t("dashboard.pipeline.failedSteps")}
                value={t("dashboard.units.percent", {
                  value: data?.pipeline.error_rate ?? 0,
                })}
              />
              <Stat
                label={t("dashboard.pipeline.averageDuration")}
                value={t("dashboard.units.milliseconds", {
                  value: Math.round(data?.pipeline.average_latency_ms ?? 0),
                })}
              />
              <Stat
                label={t("dashboard.pipeline.failedExecutions")}
                value={number.format(data?.pipeline.failed_executions ?? 0)}
              />
              {data?.ai && (
                <Stat
                  label={t("dashboard.pipeline.aiVolume")}
                  hint={t("dashboard.pipeline.aiVolumeHint")}
                  value={number.format(data.ai.tokens ?? 0)}
                />
              )}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.files.title")}</CardTitle>
            <CardDescription>
              {t("dashboard.files.description")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl>
              <Stat
                label={t("dashboard.files.count")}
                value={number.format(data?.files.count ?? 0)}
              />
              <Stat
                label={t("dashboard.files.stored")}
                value={t("dashboard.units.megabytes", {
                  value: ((data?.files.bytes ?? 0) / 1024 / 1024).toFixed(2),
                })}
              />
              <Stat
                label={t("dashboard.files.quarantined")}
                value={number.format(data?.files.quarantined ?? 0)}
              />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("dashboard.mailboxes.title")}</CardTitle>
            <CardDescription>
              {t("dashboard.mailboxes.description")}
            </CardDescription>
            {can("mailboxes.manage") && (
              <CardAction>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/mailboxes">
                    {t("dashboard.mailboxes.manage")}
                  </Link>
                </Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            {data && data.mailboxes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("dashboard.mailboxes.empty")}
              </p>
            ) : (
              <ul className="flex flex-col">
                {data?.mailboxes.map((mailbox) => {
                  // A send-only box is never collected: "pending" is its normal state.
                  const sendOnly =
                    mailbox.send_only && mailbox.status === "pending";
                  const state = sendOnly
                    ? {
                        label: t("dashboard.mailboxes.sendOnly"),
                        tone: "secondary" as const,
                      }
                    : isKnownMailboxStatus(mailbox.status)
                      ? {
                          label: t(
                            `dashboard.mailboxes.status.${mailbox.status}`,
                          ),
                          tone: mailboxTones[mailbox.status],
                        }
                      : { label: mailbox.status, tone: "warning" as const };
                  return (
                    <li
                      key={mailbox.id}
                      className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {mailbox.name}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {sendOnly
                            ? t("dashboard.mailboxes.sendOnlyDetail")
                            : mailbox.last_sync_at
                              ? t("dashboard.mailboxes.syncedOn", {
                                  date: new Date(
                                    mailbox.last_sync_at,
                                  ).toLocaleString(locale),
                                })
                              : t("dashboard.mailboxes.neverSynced")}
                        </p>
                      </div>
                      <Badge variant={state.tone}>{state.label}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
