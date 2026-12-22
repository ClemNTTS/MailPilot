"use client";

import { type UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "use-intl";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { isSendOnly, type Mailbox } from "./mailbox-model";

export function MailboxStats({
  mailboxes,
}: {
  mailboxes: UseQueryResult<Mailbox[]>;
}) {
  const t = useTranslations();
  // Send-only boxes are not expected to connect: they stay out of the ratio.
  const sendOnlyCount = mailboxes.data?.filter(isSendOnly).length ?? 0;
  const collected = mailboxes.data?.filter((item) => !isSendOnly(item)) ?? [];
  const connectedCount = collected.filter((item) =>
    item.status.startsWith("connected"),
  ).length;

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="pb-3">
          <CardDescription>{t("mailboxes.stats.configured")}</CardDescription>
          <CardTitle className="text-3xl">
            {mailboxes.data?.length ?? "—"}
          </CardTitle>
        </CardHeader>
      </Card>
      <Card>
        <CardHeader className="pb-3">
          <CardDescription>{t("mailboxes.stats.collected")}</CardDescription>
          {!mailboxes.data ? (
            <CardTitle className="text-3xl">—</CardTitle>
          ) : collected.length ? (
            <CardTitle className="text-3xl">
              {connectedCount} / {collected.length}
            </CardTitle>
          ) : (
            <CardTitle className="text-xl">
              {t("mailboxes.stats.noneYet")}
            </CardTitle>
          )}
        </CardHeader>
        {mailboxes.data && (
          <CardContent className="text-xs text-muted-foreground">
            {collected.length
              ? `${t("counts.mailboxes.connected", { connected: connectedCount, total: collected.length })} `
              : sendOnlyCount > 0
                ? ""
                : t("mailboxes.stats.connectFirst")}
            {sendOnlyCount > 0 &&
              t("counts.mailboxes.sendOnly", { count: sendOnlyCount })}
          </CardContent>
        )}
      </Card>
      <Card>
        <CardHeader className="pb-3">
          <CardDescription>{t("mailboxes.stats.frequency")}</CardDescription>
          <CardTitle className="text-xl">
            {t("mailboxes.stats.everyFiveMinutes")}
          </CardTitle>
        </CardHeader>
      </Card>
    </div>
  );
}
