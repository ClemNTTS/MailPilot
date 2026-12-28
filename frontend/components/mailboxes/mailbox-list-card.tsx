"use client";

import { type UseQueryResult } from "@tanstack/react-query";
import {
  KeyRound,
  Link2Off,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { RemoveExamples } from "@/components/onboarding/remove-examples";
import { ProviderLogo } from "@/components/provider-logo";
import { useCan } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { intlLocale } from "@/lib/i18n";
import {
  isSendOnly,
  mailboxStatusLabel,
  type CaseType,
  type Mailbox,
} from "./mailbox-model";
import { type MailboxMutations } from "./use-mailbox-mutations";

export function MailboxListCard({
  mailboxes,
  caseTypes,
  test,
  sync,
  oauthDisconnect,
  setOauthMailbox,
  openEdit,
  openCreate,
}: {
  mailboxes: UseQueryResult<Mailbox[]>;
  caseTypes: UseQueryResult<CaseType[]>;
  test: MailboxMutations["test"];
  sync: MailboxMutations["sync"];
  oauthDisconnect: MailboxMutations["oauthDisconnect"];
  setOauthMailbox: (value: Mailbox | undefined) => void;
  openEdit: (mailbox: Mailbox) => void;
  openCreate: () => void;
}) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const canRemoveExamples = useCan()("settings.manage");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("mailboxes.list.title")}</CardTitle>
        <CardDescription>{t("mailboxes.list.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {mailboxes.isPending ? (
          <div className="space-y-3">
            {[0, 1].map((item) => (
              <Skeleton key={item} className="h-20 rounded-xl" />
            ))}
          </div>
        ) : mailboxes.data?.length ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("mailboxes.list.columns.mailbox")}</TableHead>
                  <TableHead>{t("mailboxes.list.columns.servers")}</TableHead>
                  <TableHead>{t("mailboxes.list.columns.caseType")}</TableHead>
                  <TableHead>{t("mailboxes.list.columns.state")}</TableHead>
                  <TableHead className="text-right">
                    {t("common.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mailboxes.data.map((mailbox) => (
                  <TableRow key={mailbox.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <ProviderLogo
                          provider={mailbox.provider}
                          label={mailbox.name}
                          className="size-9 rounded-lg"
                        />
                        <div>
                          <p className="font-medium">{mailbox.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {mailbox.email_address}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <p>
                        IMAP {mailbox.host}:{mailbox.port}
                      </p>
                      <p>
                        SMTP {mailbox.smtp_host || mailbox.host}:
                        {mailbox.smtp_port}
                        {" · "}
                        {mailbox.smtp_security === "plain"
                          ? t("mailboxes.list.smtpSecurity.plain")
                          : mailbox.smtp_security === "starttls"
                            ? t("mailboxes.list.smtpSecurity.starttls")
                            : mailbox.smtp_security === "ssl"
                              ? t("mailboxes.list.smtpSecurity.ssl")
                              : t("mailboxes.list.smtpSecurity.auto")}
                      </p>
                    </TableCell>
                    <TableCell>
                      {caseTypes.data?.find(
                        (item) => item.id === mailbox.case_type_id,
                      )?.name || t("mailboxes.list.noCaseType")}
                      {(mailbox.additional_case_type_ids?.length ?? 0) > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {t("mailboxes.list.otherTypes", {
                            count: mailbox.additional_case_type_ids.length,
                          })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1.5">
                        {isSendOnly(mailbox) && (
                          <Badge variant="outline">
                            {t("mailboxes.list.sendOnlyDemo")}
                          </Badge>
                        )}
                        {/* "À tester" would read as a pending fault here. */}
                        {!(
                          isSendOnly(mailbox) && mailbox.status === "pending"
                        ) && (
                          <Badge
                            variant={
                              mailbox.status.startsWith("connected")
                                ? "default"
                                : mailbox.status === "failed"
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {mailboxStatusLabel(t, mailbox.status)}
                          </Badge>
                        )}
                        {!mailbox.sync_enabled && !isSendOnly(mailbox) && (
                          <Badge variant="secondary">
                            {t("mailboxes.list.syncPaused")}
                          </Badge>
                        )}
                        {mailbox.auth_mode === "oauth" && (
                          <Badge variant="outline">
                            {mailbox.status === "connected_simulated"
                              ? t("mailboxes.list.noProviderCall")
                              : t("mailboxes.list.secureOauth")}
                          </Badge>
                        )}
                        {isSendOnly(mailbox) && !mailbox.last_sync_at ? (
                          <p className="text-xs text-muted-foreground">
                            {t("mailboxes.list.sendOnlyNote")}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {mailbox.last_sync_at
                              ? t("mailboxes.list.lastSync", {
                                  date: new Date(
                                    mailbox.last_sync_at,
                                  ).toLocaleString(locale),
                                  uid: String(
                                    mailbox.last_uid_processed ?? "—",
                                  ),
                                })
                              : t("mailboxes.list.neverSynced", {
                                  uid: String(
                                    mailbox.last_uid_processed ?? "—",
                                  ),
                                })}
                          </p>
                        )}
                        {mailbox.last_sync_duration_ms !== undefined && (
                          <p className="text-xs text-muted-foreground">
                            {t("counts.mailboxes.messages", {
                              count: mailbox.last_sync_message_count ?? 0,
                            })}{" "}
                            · {Math.round(mailbox.last_sync_duration_ms ?? 0)}{" "}
                            ms
                          </p>
                        )}
                        {mailbox.last_sync_error && (
                          <p className="max-w-xs text-xs text-destructive">
                            {mailbox.last_sync_error}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {mailbox.auth_mode === "oauth" &&
                          !mailbox.status.startsWith("connected") && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setOauthMailbox(mailbox)}
                            >
                              <KeyRound className="size-4" />
                              {t("mailboxes.list.reconnect")}
                            </Button>
                          )}
                        {mailbox.auth_mode === "oauth" &&
                          mailbox.status.startsWith("connected") && (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={t("mailboxes.list.revokeOauth", {
                                name: mailbox.name,
                              })}
                              disabled={oauthDisconnect.isPending}
                              onClick={() => oauthDisconnect.mutate(mailbox)}
                            >
                              <Link2Off className="size-4" />
                            </Button>
                          )}
                        {mailbox.is_example && canRemoveExamples && (
                          <RemoveExamples compact />
                        )}
                        {!mailbox.is_example && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t("mailboxes.list.editMailbox", {
                              name: mailbox.name,
                            })}
                            onClick={() => openEdit(mailbox)}
                            title={t("common.edit")}
                          >
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={test.isPending}
                          onClick={() => test.mutate(mailbox)}
                        >
                          <ShieldCheck className="size-4" />
                          {t("common.test")}
                        </Button>
                        {!isSendOnly(mailbox) && !mailbox.is_example && (
                          <Button
                            size="sm"
                            disabled={sync.isPending}
                            onClick={() => sync.mutate(mailbox.id)}
                          >
                            <RefreshCw
                              className={`size-4 ${sync.isPending ? "animate-spin" : ""}`}
                            />
                            {t("mailboxes.list.sync")}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 py-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-muted">
              <Server className="size-6 text-muted-foreground" />
            </div>
            <div>
              <p className="font-medium">{t("mailboxes.list.emptyTitle")}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("mailboxes.list.emptyDescription")}
              </p>
            </div>
            <Button onClick={openCreate}>
              <Plus className="size-4" />
              {t("mailboxes.list.connectFirst")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
