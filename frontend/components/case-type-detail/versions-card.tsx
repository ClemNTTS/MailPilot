"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CircleCheck, History } from "lucide-react";

import { useFormatter, useTranslations } from "use-intl";
import { api } from "@/app/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { CaseType } from "./types";

/** What a version is to the cases that arrive now. */
export function versionState(version: CaseType) {
  if (version.status !== "published") return "draft" as const;
  return version.is_active ? ("inForce" as const) : ("replaced" as const);
}

export function VersionsCard({
  id,
  versions,
  manage,
  onChanged,
}: {
  id: string;
  versions: { data?: CaseType[] };
  manage: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations();
  const [target, setTarget] = useState<CaseType>();
  // The button that opened the confirmation: the keyboard goes back to it on closing.
  const opener = useRef<HTMLButtonElement | null>(null);
  const format = useFormatter();
  const [restored, setRestored] = useState<number>();
  const inForce = versions.data?.find((version) => version.is_active);
  const restore = useMutation({
    mutationFn: (version: CaseType) =>
      api.post("/api/v1/case-types/{case_type_id}/activate", {
        path: { case_type_id: version.id },
      }),
    onSuccess: async (item) => {
      setTarget(undefined);
      setRestored(item.version);
      await onChanged();
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("caseTypes.versions.title")}</CardTitle>
        <CardDescription>{t("caseTypes.versions.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <p
          role="status"
          className="text-sm text-muted-foreground [&:not(:empty)]:mb-3"
        >
          {restored !== undefined &&
            t("caseTypes.versions.restored", { version: restored })}
        </p>
        <ul className="divide-y rounded-xl border">
          {versions.data?.map((version) => {
            const state = versionState(version);
            return (
              <li
                key={version.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
              >
                <Link
                  href={`/case-types/${version.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                  aria-current={version.id === id ? "page" : undefined}
                >
                  {t("caseTypes.versions.name", { version: version.version })}
                </Link>
                <Badge
                  variant={
                    state === "inForce"
                      ? "success"
                      : state === "draft"
                        ? "secondary"
                        : "outline"
                  }
                >
                  {state === "inForce" && <CircleCheck aria-hidden />}
                  {t(`caseTypes.versions.state.${state}`)}
                </Badge>
                {version.id === id && (
                  <span className="text-sm text-muted-foreground">
                    {t("caseTypes.versions.shown")}
                  </span>
                )}
                {version.published_at && (
                  <span className="text-sm text-muted-foreground">
                    {t("caseTypes.versions.publishedOn", {
                      date: format.dateTime(new Date(version.published_at), {
                        dateStyle: "medium",
                      }),
                    })}
                  </span>
                )}
                {manage && state === "replaced" && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    aria-label={t("caseTypes.versions.restoreLabel", {
                      version: version.version,
                    })}
                    onClick={(event) => {
                      opener.current = event.currentTarget;
                      restore.reset();
                      setTarget(version);
                    }}
                  >
                    <History data-icon="inline-start" />
                    {t("caseTypes.versions.restore")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
      <Dialog
        open={target !== undefined}
        onOpenChange={(open) => !open && setTarget(undefined)}
      >
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            if (!opener.current?.isConnected) return;
            event.preventDefault();
            opener.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("caseTypes.versions.restoreTitle", {
                version: target?.version ?? 0,
              })}
            </DialogTitle>
            <DialogDescription>
              {inForce
                ? t("caseTypes.versions.restoreDescription", {
                    version: target?.version ?? 0,
                    current: inForce.version,
                  })
                : t("caseTypes.versions.restoreDescriptionNone", {
                    version: target?.version ?? 0,
                  })}
            </DialogDescription>
          </DialogHeader>
          {restore.error && (
            <Alert variant="destructive">
              <AlertDescription>{restore.error.message}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={restore.isPending}
              onClick={() => target && restore.mutate(target)}
            >
              {t("caseTypes.versions.restoreConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
