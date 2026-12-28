"use client";

import { useQuery } from "@tanstack/react-query";
import { DatabaseBackup } from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { api } from "@/app/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { components } from "@/lib/api-schema";
import { intlLocale } from "@/lib/i18n";

export type Backups = components["schemas"]["BackupsOut"];
type Status = "absent" | "stopped" | "off" | "failed" | "active";

const BADGE = {
  absent: "outline",
  stopped: "destructive",
  off: "outline",
  failed: "destructive",
  active: "success",
} as const;
const RESTART = "docker compose up -d backup-schedule";
const CODE = "rounded bg-muted px-1 font-mono text-xs break-all";
const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

function statusOf(state: Backups): Status {
  if (!state.installed) return "absent";
  // Switched off first: a service set not to back up is not one that broke down.
  if (!state.enabled) return "off";
  if (!state.alive) return "stopped";
  return state.failure ? "failed" : "active";
}

/** 143360 → « 140 ko »: the size a person compares with the room left on the disk. */
function sizeOf(bytes: number, locale: string): string {
  const rank = Math.min(
    UNITS.length - 1,
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
  );
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: UNITS[rank],
    maximumFractionDigits: rank > 1 ? 1 : 0,
  }).format(bytes / 1024 ** rank);
}

/** The scheduled backups: when the last one was made, and whether the next will be. */
export function BackupsCard() {
  const backups = useQuery({
    queryKey: ["system", "backups"],
    queryFn: () => api.get("/api/v1/system/backups"),
    refetchInterval: 60_000,
  });
  return backups.data ? <BackupsView state={backups.data} /> : null;
}

export function BackupsView({ state }: { state: Backups }) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const status = statusOf(state);
  const moment = (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      dateStyle: "long",
      timeStyle: "short",
    });
  return (
    <Card id="sauvegardes" className="scroll-mt-20">
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <DatabaseBackup />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{t("settings.backups.title")}</CardTitle>
            <Badge variant={BADGE[status]}>
              {t(`settings.backups.status.${status}`)}
            </Badge>
          </div>
          <CardDescription>
            {status === "absent"
              ? t("settings.backups.absent")
              : status === "off"
                ? t("settings.backups.off")
                : t(
                    `settings.backups.${status === "stopped" ? "scheduleStopped" : "schedule"}`,
                    {
                      at: state.at ?? "",
                      keep: state.keep ?? 0,
                    },
                  )}
          </CardDescription>
        </div>
      </CardHeader>
      {status !== "absent" && (
        <CardContent className="flex flex-col gap-3 text-sm">
          {status === "stopped" && (
            <Alert variant="destructive" role="status">
              <AlertDescription>
                {t("settings.backups.stopped")}{" "}
                <code className={CODE}>{RESTART}</code>
              </AlertDescription>
            </Alert>
          )}
          {state.failure && status === "failed" && (
            <Alert variant="destructive" role="status">
              <AlertDescription className="flex flex-col gap-2">
                <span>
                  {t("settings.backups.failed", {
                    date: moment(state.failure.at),
                  })}
                </span>
                {state.failure.detail.length > 0 && (
                  <pre
                    tabIndex={0}
                    className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs break-words whitespace-pre-wrap text-foreground"
                  >
                    {state.failure.detail.join("\n")}
                  </pre>
                )}
              </AlertDescription>
            </Alert>
          )}
          {state.last ? (
            <div>
              <p>
                {t("settings.backups.last", {
                  date: moment(state.last.at),
                  size: sizeOf(state.last.size, locale),
                })}
              </p>
              <p className="break-all text-xs text-muted-foreground">
                {state.last.file}
              </p>
            </div>
          ) : (
            status === "active" && (
              <p>{t("settings.backups.none", { at: state.at ?? "" })}</p>
            )
          )}
          {state.problem && (
            <p className="text-muted-foreground">
              {t("settings.backups.problem")}{" "}
              <code className={CODE}>{state.problem}</code>
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("settings.backups.reminder")}
          </p>
        </CardContent>
      )}
    </Card>
  );
}
