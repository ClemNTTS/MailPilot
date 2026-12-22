"use client";

import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";

import { useLocale, useTranslations } from "use-intl";
import { apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { intlLocale, type T } from "@/lib/i18n";

type AuditEvent = {
  id: string;
  created_at: string;
  event_type: string;
  entity_type?: string;
  user_id?: string | null;
  message: string;
};
type Member = { id: string; full_name: string };

type Key = Parameters<T>[0];

/** What an event is about, in the words of the interface. Unknown kinds are not shown. */
function subject(t: T, entityType?: string): string | undefined {
  if (!entityType || !/^[a-z_]+$/.test(entityType)) return undefined;
  const key = `audit.subjects.${entityType}` as Key;
  return t.has(key) ? t(key) : undefined;
}

export default function AuditPage() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const can = useCan();
  const events = useQuery({
    queryKey: ["audit"],
    queryFn: () => apiList<AuditEvent>("/api/v1/audit"),
    refetchInterval: 30_000,
  });
  // Names for the "who": an event without a user was done by MailPilot itself.
  const members = useQuery({
    queryKey: ["users", "names"],
    queryFn: () => apiList<Member>("/api/v1/users?page_size=100"),
    // The directory belongs to who manages the accounts; others read « Un utilisateur ».
    enabled: can("users.manage"),
  });
  const names = new Map(
    (members.data ?? []).map((member) => [member.id, member.full_name]),
  );
  const author = (userId?: string | null) =>
    userId ? (names.get(userId) ?? t("audit.someone")) : t("audit.automatic");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={t("audit.eyebrow")}
        title={t("nav.items.audit")}
        description={t("audit.description")}
      />
      {events.error && (
        <Alert variant="destructive">
          <AlertDescription>{events.error.message}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("audit.latest")}</CardTitle>
          <CardDescription>
            {t("counts.audit.shown", { count: events.data?.length ?? 0 })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {events.isPending ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((item) => (
                <Skeleton key={item} className="h-16 rounded-xl" />
              ))}
            </div>
          ) : events.data?.length ? (
            <div className="relative before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-border">
              {events.data.map((item) => {
                const about = subject(t, item.entity_type);
                return (
                  <div key={item.id} className="relative flex gap-4 pb-5">
                    <div className="z-10 flex size-10 shrink-0 items-center justify-center rounded-full border bg-background text-primary">
                      <History />
                    </div>
                    <div className="min-w-0 flex-1 rounded-xl border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          variant={item.user_id ? "secondary" : "outline"}
                          title={item.event_type}
                        >
                          {author(item.user_id)}
                        </Badge>
                        <time className="text-xs text-muted-foreground">
                          {new Date(item.created_at).toLocaleString(locale)}
                        </time>
                      </div>
                      <p className="mt-2 text-sm">{item.message}</p>
                      {about && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("audit.about", { subject: about })}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {t("audit.empty")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
