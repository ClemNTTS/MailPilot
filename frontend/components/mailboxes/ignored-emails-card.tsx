"use client";

import { useQuery } from "@tanstack/react-query";
import { MailX } from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { apiJson } from "@/app/api";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { intlLocale } from "@/lib/i18n";

type IgnoredEmail = {
  id: string;
  mailbox_name: string;
  reason: string;
  subject: string;
  sender: string | null;
  received_at: string;
};

const reasons = [
  "bounce",
  "automatic_reply",
  "notification",
  "own_message",
] as const;
type Reason = (typeof reasons)[number];

function isReason(value: string): value is Reason {
  return (reasons as readonly string[]).includes(value);
}

export function IgnoredEmailsCard() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const ignored = useQuery({
    queryKey: ["mailboxes", "ignored"],
    queryFn: () => apiJson<IgnoredEmail[]>("/api/v1/mailboxes/ignored"),
  });
  const items = ignored.data ?? [];
  return (
    <Card id="ecartes">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MailX className="size-4" />
          {t("mailboxes.ignored.title")}
        </CardTitle>
        <CardDescription>{t("mailboxes.ignored.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {ignored.isLoading
              ? t("common.loading")
              : t("mailboxes.ignored.empty")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {t("mailboxes.ignored.columns.receivedAt")}
                </TableHead>
                <TableHead>
                  {t("mailboxes.ignored.columns.senderAndSubject")}
                </TableHead>
                <TableHead>{t("mailboxes.ignored.columns.reason")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const known = isReason(item.reason) ? item.reason : undefined;
                return (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-sm">
                      {new Date(item.received_at).toLocaleString(locale, {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </TableCell>
                    <TableCell className="max-w-56 lg:max-w-xs xl:max-w-md">
                      <p className="truncate text-sm font-medium">
                        {item.subject || t("mailboxes.ignored.noSubject")}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.sender && item.mailbox_name
                          ? t("mailboxes.ignored.receivedOn", {
                              sender: item.sender,
                              mailbox: item.mailbox_name,
                            })
                          : item.sender || item.mailbox_name}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.reason === "bounce" ? "warning" : "secondary"
                        }
                        title={
                          known
                            ? t(`mailboxes.ignored.reasons.${known}.help`)
                            : undefined
                        }
                      >
                        {known
                          ? t(`mailboxes.ignored.reasons.${known}.label`)
                          : item.reason}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
