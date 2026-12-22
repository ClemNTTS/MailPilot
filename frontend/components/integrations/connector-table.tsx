"use client";

import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import {
  Ellipsis,
  FileText,
  History,
  Pencil,
  ScrollText,
  Send,
  Trash2,
  Webhook,
} from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { intlLocale } from "@/lib/i18n";

import { eventLabels, moment } from "./connector-utils";
import type { Connector, Delivery, Options, SendResult } from "./types";

type Props = {
  connectors: UseQueryResult<Connector[]>;
  options: UseQueryResult<Options>;
  toggle: UseMutationResult<Connector, Error, Connector>;
  test: UseMutationResult<SendResult, Error, Connector>;
  retry: UseMutationResult<SendResult, Error, Delivery>;
  openForm: (item?: Connector) => void;
  setHistory: (item: Connector) => void;
  setGuide: (item: Connector) => void;
  setRemoving: (item: Connector) => void;
};

export function ConnectorTable({
  connectors,
  options,
  toggle,
  test,
  retry,
  openForm,
  setHistory,
  setGuide,
  setRemoving,
}: Props) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  return (
    <Card>
      <CardContent>
        {connectors.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : !connectors.data?.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Webhook />
              </EmptyMedia>
              <EmptyTitle>{t("integrations.empty.title")}</EmptyTitle>
              <EmptyDescription>
                {t("integrations.empty.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("integrations.list.connector")}</TableHead>
                <TableHead>{t("integrations.list.when")}</TableHead>
                <TableHead>{t("integrations.list.payload")}</TableHead>
                <TableHead>{t("integrations.list.lastDelivery")}</TableHead>
                <TableHead>{t("common.active")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {connectors.data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="font-medium">{item.name}</div>
                    <div className="max-w-xs truncate text-xs text-muted-foreground">
                      {item.endpoint_url}
                    </div>
                    {!item.has_secret && (
                      <div className="text-xs text-muted-foreground">
                        {t("integrations.list.unsigned")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {eventLabels(t, item.event_types).map((label) => (
                        <Badge key={label} variant="secondary">
                          {label}
                        </Badge>
                      ))}
                    </div>
                    {item.case_type && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {item.case_type.name
                          ? t("integrations.list.onlyType", {
                              name: item.case_type.name,
                            })
                          : t("integrations.list.onlyDeletedType")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {item.payload_kind === "document" ? (
                      <>
                        <div className="flex items-center gap-1">
                          <FileText className="size-4 text-muted-foreground" />
                          {item.template?.name
                            ? t("integrations.list.document", {
                                name: item.template.name,
                              })
                            : t("integrations.list.documentUnnamed")}
                        </div>
                        {item.template && !item.template.available && (
                          <Badge variant="destructive" className="mt-1">
                            {t("integrations.list.templateUnavailable")}
                          </Badge>
                        )}
                      </>
                    ) : (
                      t("integrations.list.caseData")
                    )}
                  </TableCell>
                  <TableCell>
                    {item.last_delivery_error ? (
                      <Badge variant="destructive">
                        {t("integrations.delivery.failed")}
                      </Badge>
                    ) : (
                      moment(locale, item.last_delivery_at)
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={t("integrations.list.enable", {
                        name: item.name,
                      })}
                      checked={item.status === "enabled"}
                      disabled={toggle.isPending}
                      onCheckedChange={() => toggle.mutate(item)}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={test.isPending}
                        onClick={() => test.mutate(item)}
                      >
                        {test.isPending && test.variables?.id === item.id ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <Send data-icon="inline-start" />
                        )}
                        {t("integrations.list.sendTest")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          retry.reset();
                          setHistory(item);
                        }}
                      >
                        <History data-icon="inline-start" />
                        {t("integrations.list.history")}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t("integrations.list.moreActions", {
                              name: item.name,
                            })}
                          >
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              disabled={!options.data}
                              onSelect={() => openForm(item)}
                            >
                              <Pencil />
                              {t("common.edit")}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setGuide(item)}>
                              <ScrollText />
                              {t("integrations.list.guide")}
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                          <DropdownMenuSeparator />
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setRemoving(item)}
                            >
                              <Trash2 />
                              {t("common.delete")}
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
