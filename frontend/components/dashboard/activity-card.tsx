"use client";

import { useTranslations } from "use-intl";
import { Inbox } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  Card,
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

import type { Metrics } from "@/components/dashboard/types";

export function ActivityCard({
  activity,
  activityConfig,
  dayLabel,
  dayLong,
  loading,
  receivedOverPeriod,
}: {
  activity: NonNullable<Metrics["activity"]>;
  activityConfig: ChartConfig;
  dayLabel: Intl.DateTimeFormat;
  dayLong: Intl.DateTimeFormat;
  loading: boolean;
  receivedOverPeriod: number;
}) {
  const t = useTranslations();
  return (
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
  );
}
