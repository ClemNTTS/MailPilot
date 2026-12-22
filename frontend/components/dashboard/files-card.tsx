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

export function FilesCard({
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
        <CardTitle>{t("dashboard.files.title")}</CardTitle>
        <CardDescription>{t("dashboard.files.description")}</CardDescription>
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
  );
}
