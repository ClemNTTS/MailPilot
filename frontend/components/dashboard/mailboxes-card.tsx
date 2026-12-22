"use client";

import Link from "next/link";
import { useTranslations } from "use-intl";

import type { useCan } from "@/components/session";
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

import type { Metrics } from "@/components/dashboard/types";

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

export function MailboxesCard({
  can,
  data,
  locale,
}: {
  can: ReturnType<typeof useCan>;
  data: Metrics | undefined;
  locale: string;
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dashboard.mailboxes.title")}</CardTitle>
        <CardDescription>
          {t("dashboard.mailboxes.description")}
        </CardDescription>
        {can("mailboxes.manage") && (
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <Link href="/mailboxes">{t("dashboard.mailboxes.manage")}</Link>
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
                      label: t(`dashboard.mailboxes.status.${mailbox.status}`),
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
  );
}
