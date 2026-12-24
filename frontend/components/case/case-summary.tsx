"use client";

import Link from "next/link";
import { Mail } from "lucide-react";
import { useTranslations } from "use-intl";

import type { CaseEmail, CaseValue, Detail } from "@/components/case/types";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { riskLabel } from "@/lib/case-labels";
import { statusLabel, statusTone } from "@/lib/case-status";
import type { ExchangeState } from "@/lib/exchange";

export function CaseSummary({
  data,
  risk,
  missing,
  uncertain,
  failedChecks,
  exchange,
  received,
  openType,
}: {
  data: Detail;
  risk: ReturnType<typeof riskLabel>;
  missing: CaseValue[];
  uncertain: CaseValue[];
  failedChecks: Detail["validations"];
  exchange: ExchangeState;
  received: CaseEmail[];
  /** The account may read the configuration: the name of the type leads to it. */
  openType: boolean;
}) {
  const t = useTranslations();
  const type = data.case_type;
  const figure = (chunks: React.ReactNode) => (
    <span className="font-medium tabular-nums">{chunks}</span>
  );
  return (
    <>
      <Card className="mb-4">
        <CardContent className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
          {type && (
            // A line of its own: a long name stays whole at every width.
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 sm:col-span-2 xl:col-span-4">
              <p className="text-xs text-muted-foreground">
                {t("cases.detail.summary.type")}
              </p>
              <p className="text-sm font-medium break-words">
                {openType ? (
                  <Link
                    href={`/case-types/${type.id}`}
                    className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {type.name}
                  </Link>
                ) : (
                  type.name
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {type.is_active
                  ? t("cases.detail.summary.typeVersionInForce", {
                      version: type.version,
                    })
                  : type.active_version != null
                    ? t("cases.detail.summary.typeVersionReplaced", {
                        version: type.version,
                        current: type.active_version,
                      })
                    : t("cases.detail.summary.typeVersion", {
                        version: type.version,
                      })}
              </p>
            </div>
          )}
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.state")}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge variant={statusTone(data.case.status)}>
                {statusLabel(t, data.case.status)}
              </Badge>
              <Badge variant={risk.tone}>{risk.label}</Badge>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.completeness")}
            </p>
            <div className="mt-1.5 flex items-center gap-3">
              <Progress
                value={Math.max(0, Math.min(data.case.completeness_score, 100))}
                aria-label={t("cases.completeness")}
              />
              <span className="text-sm font-medium whitespace-nowrap tabular-nums">
                {t("cases.percent", {
                  value: Math.round(data.case.completeness_score),
                })}
              </span>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.fields")}
            </p>
            <p className="mt-1 text-sm">
              {t.rich("cases.detail.summary.fieldCounts", {
                missing: missing.length,
                uncertain: uncertain.length,
                n: figure,
              })}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.checks")}
            </p>
            <p className="mt-1 text-sm">
              {t.rich("cases.detail.summary.checkCounts", {
                failed: failedChecks.length,
                total: data.validations.length,
                n: figure,
              })}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 gap-3">
            <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {t("cases.detail.exchange.title")}
              </p>
              <p className="mt-0.5 text-sm font-medium">{exchange.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {exchange.detail}
              </p>
              {missing.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("cases.detail.exchange.missing", {
                    fields: missing.map((item) => item.label).join(", "),
                  })}
                </p>
              )}
              {exchange.next && (
                <p className="mt-1 text-sm font-medium">{exchange.next}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
            <Badge variant={exchange.tone}>
              {t("cases.detail.exchange.turn", { turn: exchange.turn })}
            </Badge>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("cases.detail.exchange.counts", {
                received: received.length,
                sent: data.emails.length - received.length,
              })}
            </p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
