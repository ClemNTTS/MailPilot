"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpCircle,
  Circle,
  CircleCheck,
  CircleX,
  ExternalLink,
} from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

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
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import type { components } from "@/lib/api-schema";

type Step = components["schemas"]["UpdateStepOut"];

// The command that starts the container an update from the application needs. It holds
// the access to Docker, so an installation starts without it.
const ENABLE = "docker compose --profile self-update up -d";

/** The three steps of an update, and a bar while it runs. */
function UpdateSteps({ steps }: { steps: Step[] }) {
  const t = useTranslations();
  const label = (step: Step) => t(`settings.version.steps.${step.key}`);
  const current = steps.findIndex((step) => step.status === "running");
  const done = steps.filter((step) => step.status === "done").length;
  return (
    <div className="flex flex-col gap-3">
      {current >= 0 && (
        <Progress
          // A step under way counts for half: the bar moves when it starts.
          value={Math.round(((done + 0.5) / steps.length) * 100)}
          aria-label={t("settings.version.stepOf", {
            index: current + 1,
            total: steps.length,
            step: label(steps[current]),
          })}
        />
      )}
      <ol
        aria-label={t("settings.version.stepsLabel")}
        className="flex flex-col gap-2 text-sm"
      >
        {steps.map((step) => (
          <li key={step.key} className="flex items-center gap-2">
            {step.status === "done" ? (
              <CircleCheck className="size-4 text-primary" aria-hidden />
            ) : step.status === "running" ? (
              <Spinner />
            ) : step.status === "failed" ? (
              <CircleX className="size-4 text-destructive" aria-hidden />
            ) : (
              <Circle className="size-4 text-muted-foreground" aria-hidden />
            )}
            <span
              className={
                step.status === "pending" ? "text-muted-foreground" : undefined
              }
            >
              {label(step)}
            </span>
            <span className="sr-only">
              {t(`settings.version.stepStatus.${step.status}`)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function VersionCard() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const version = useQuery({
    queryKey: ["system", "version"],
    queryFn: () => api.get("/api/v1/system/version"),
    // The API restarts during an update: keep asking instead of giving up.
    retry: 20,
    retryDelay: 3000,
    refetchInterval: (query) => {
      const update = query.state.data?.self_update;
      return update?.state === "running" || update?.requested ? 4000 : false;
    },
  });
  const update = useMutation({
    mutationFn: () => api.post("/api/v1/system/update"),
    onSuccess: async () => {
      setError(undefined);
      setConfirming(false);
      await queryClient.invalidateQueries({ queryKey: ["system", "version"] });
    },
    onError: (failure: Error) => setError(failure.message),
  });
  if (!version.data) return null;
  const data = version.data;
  const self = data.self_update;
  const busy = self.state === "running" || self.requested;
  return (
    <Card id="version" className="scroll-mt-20">
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ArrowUpCircle />
        </div>
        <div className="flex-1">
          <CardTitle>
            {t("settings.version.title", { version: data.current })}
          </CardTitle>
          <CardDescription>
            {!data.check_enabled
              ? t("settings.version.checkDisabled")
              : data.update_available
                ? t("settings.version.updateAvailable")
                : data.latest
                  ? t("settings.version.upToDate")
                  : t("settings.version.latestUnknown")}
          </CardDescription>
        </div>
        {data.update_available && (
          <Badge variant="secondary">
            {t("settings.version.available", { version: data.latest ?? "" })}
          </Badge>
        )}
      </CardHeader>
      {(data.update_available || self.state !== "idle" || busy) && (
        <CardContent className="flex flex-col gap-3">
          {busy && (
            <Alert>
              <AlertDescription className="flex items-center gap-2">
                {self.steps.length === 0 && <Spinner />}
                {t("settings.version.running")}
              </AlertDescription>
            </Alert>
          )}
          {!busy && self.state === "done" && (
            <Alert>
              <AlertDescription>
                {t("settings.version.done", { version: data.current })}
              </AlertDescription>
            </Alert>
          )}
          {!busy && self.state === "failed" && (
            <Alert variant="destructive">
              <AlertDescription>
                {t("settings.version.failed")}
              </AlertDescription>
            </Alert>
          )}
          {self.steps.length > 0 && (busy || self.state === "failed") && (
            <UpdateSteps steps={self.steps} />
          )}
          {self.log.length > 0 && self.state === "failed" && !busy && (
            <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs">
              {self.log.join("\n")}
            </pre>
          )}
          {data.update_available && !busy && self.available && (
            <div className="flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <span className="text-sm">
                    {t("settings.version.confirmText")}
                  </span>
                  <Button
                    type="button"
                    disabled={update.isPending}
                    onClick={() => update.mutate()}
                  >
                    {t("settings.version.confirm")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setConfirming(false)}
                  >
                    {t("common.cancel")}
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={() => setConfirming(true)}>
                  <ArrowUpCircle data-icon="inline-start" />
                  {t("settings.version.updateTo", {
                    version: data.latest ?? "",
                  })}
                </Button>
              )}
            </div>
          )}
          {data.update_available && !busy && !self.available && (
            <>
              {!self.pinned && (
                <>
                  <p className="text-sm">{t("settings.version.enable")}</p>
                  <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm">
                    {ENABLE}
                  </pre>
                  <p className="text-sm text-muted-foreground">
                    {t("settings.version.enableNote")}
                  </p>
                </>
              )}
              <p className="text-sm text-muted-foreground">
                {self.pinned
                  ? t("settings.version.pinned")
                  : t("settings.version.manual")}
              </p>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm">
                {data.commands.join("\n")}
              </pre>
            </>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {data.release_url && data.update_available && (
            <a
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
              href={data.release_url}
              target="_blank"
              rel="noreferrer"
            >
              {t("settings.version.releaseNotes")}
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </CardContent>
      )}
    </Card>
  );
}
