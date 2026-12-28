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
  Sparkles,
} from "lucide-react";

import { api } from "../api";
import { ActivityCard } from "@/components/dashboard/activity-card";
import { FilesCard } from "@/components/dashboard/files-card";
import { Kpi } from "@/components/dashboard/kpi";
import { MailboxesCard } from "@/components/dashboard/mailboxes-card";
import { PipelineCard } from "@/components/dashboard/pipeline-card";
import { StatusesCard } from "@/components/dashboard/statuses-card";
import { useCan } from "@/components/session";
import { GettingStarted } from "@/components/onboarding/getting-started";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type ChartConfig } from "@/components/ui/chart";
import { useWorkSummary } from "@/components/work/use-work";
import { groupCounts, groupHref, groupShares } from "@/lib/case-groups";
import { intlLocale } from "@/lib/i18n";
import { canSeeWork, workTotal } from "@/lib/work";

export default function Dashboard() {
  const query = useQuery({
    queryKey: ["metrics"],
    queryFn: () => api.get("/api/v1/metrics"),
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
  // Messages that opened no case: nothing is expected, but they are not "complete".
  const offTopic = byStatus.off_topic ?? 0;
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
            complete: counts.finished - decided - offTopic,
            decided,
            offTopic,
          })}
          icon={Sparkles}
          loading={loading}
          href={groupHref("finished")}
        />
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ActivityCard
          activity={activity}
          activityConfig={activityConfig}
          dayLabel={dayLabel}
          dayLong={dayLong}
          loading={loading}
          receivedOverPeriod={receivedOverPeriod}
        />

        <StatusesCard
          largestStatus={largestStatus}
          loading={loading}
          statuses={statuses}
          total={total}
        />
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <PipelineCard data={data} number={number} />

        <FilesCard data={data} number={number} />

        <MailboxesCard can={can} data={data} locale={locale} />
      </section>
    </>
  );
}
