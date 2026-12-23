"use client";

import { useTranslations } from "use-intl";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import { Stat } from "@/components/dashboard/stat";
import type { Metrics } from "@/components/dashboard/types";

export function PipelineCard({
  data,
  number,
}: {
  data: Metrics | undefined;
  number: Intl.NumberFormat;
}) {
  const t = useTranslations();
  return (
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
  );
}
