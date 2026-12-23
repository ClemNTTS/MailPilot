"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleCheck, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";

import { apiJson } from "@/app/api";
import { useCan, useSession } from "@/components/session";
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
import { RemoveExamples } from "./remove-examples";
import { Spinner } from "@/components/ui/spinner";

export type Checklist = {
  ai_engine: boolean;
  mailbox: boolean;
  cases: number;
  /** False when the installation runs without the examples' mail catcher. */
  examples_available?: boolean;
  demo: {
    state: "idle" | "running" | "done" | "failed" | "removed";
    detail: string | null;
  };
};

const CHECKLIST_KEY = ["setup", "checklist"];
/** Kept per account in the browser: "hidden" folds the guide, "started" remembers that
 *  this person saw it unfinished, so its ending is worth a word. */
const key = (name: string, userId: string) =>
  `mailpilot.gettingStarted.${name}.${userId}`;

function Step({
  index,
  done,
  hidden,
  title,
  badge,
  action,
  children,
}: {
  index: number;
  done: boolean;
  /** A step that no longer applies: it leaves the list. */
  hidden?: boolean;
  title: string;
  badge?: React.ReactNode;
  /** What to do next for this step; nothing once it is done. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations();
  if (hidden) return null;
  return (
    <li className="flex gap-3 rounded-lg border bg-background/60 p-4">
      <span
        aria-hidden
        className={
          done
            ? "flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
            : "flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-medium text-muted-foreground"
        }
      >
        {done ? <Check className="size-4" /> : index}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {title}
            {done && (
              <span className="sr-only">{t("gettingStarted.done")}</span>
            )}
            {badge}
          </p>
          {children}
        </div>
        {action && <div className="flex shrink-0 items-center">{action}</div>}
      </div>
    </li>
  );
}

/**
 * The guided start shown to an administrator on the dashboard until the installation
 * reads real mail: choose the AI engine, look at the examples, connect a mailbox.
 */
export function GettingStarted() {
  const t = useTranslations();
  const can = useCan();
  const session = useSession().data;
  const queryClient = useQueryClient();
  const allowed = can("settings.manage");
  const userId = session?.id;
  const [hidden, setHidden] = useState(false);
  const [started, setStarted] = useState(false);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!userId) return;
    setHidden(window.localStorage.getItem(key("hidden", userId)) === "1");
    setStarted(window.localStorage.getItem(key("started", userId)) === "1");
    setRestored(true);
  }, [userId]);

  const checklist = useQuery({
    queryKey: CHECKLIST_KEY,
    queryFn: () => apiJson<Checklist>("/api/v1/setup/checklist"),
    enabled: allowed && restored,
    retry: false,
    // While the examples load, follow them; cases appear on the dashboard as they come.
    refetchInterval: (query) =>
      query.state.data?.demo.state === "running" ? 4000 : false,
  });
  const data = checklist.data;
  const state = data?.demo.state;
  useEffect(() => {
    if (state === "done" || state === "running")
      void queryClient.invalidateQueries({ queryKey: ["metrics"] });
  }, [state, checklist.dataUpdatedAt, queryClient]);

  const complete = Boolean(data?.ai_engine && data.mailbox);
  useEffect(() => {
    if (!userId || !data || complete || started) return;
    window.localStorage.setItem(key("started", userId), "1");
    setStarted(true);
  }, [userId, data, complete, started]);

  const load = useMutation({
    mutationFn: () =>
      apiJson<Checklist["demo"]>("/api/v1/demo/load", { method: "POST" }),
    onSuccess: (demo) => {
      queryClient.setQueryData<Checklist>(CHECKLIST_KEY, (current) =>
        current ? { ...current, demo } : current,
      );
      toast.success(t("gettingStarted.demo.started"));
    },
    onError: (error: Error) => {
      toast.error(error.message);
      void queryClient.invalidateQueries({ queryKey: CHECKLIST_KEY });
    },
  });

  if (!allowed || !restored || !data || !userId) return null;

  function fold(value: boolean) {
    if (value) window.localStorage.setItem(key("hidden", userId!), "1");
    else window.localStorage.removeItem(key("hidden", userId!));
    setHidden(value);
  }
  function finish() {
    window.localStorage.removeItem(key("started", userId!));
    setStarted(false);
  }

  // Only the two required steps count; the examples are a detour.
  const required = [data.ai_engine, data.mailbox];
  const done = required.filter(Boolean).length;
  const progress = t("gettingStarted.progress", {
    done,
    total: required.length,
  });

  if (complete) {
    // Said once, and only to who followed the guide: an installation configured long
    // ago has nothing to be told.
    if (!started) return null;
    return (
      <Card data-testid="getting-started-ready" className="border-primary/30">
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <CircleCheck className="size-6 shrink-0 text-primary" aria-hidden />
          <div className="flex-1">
            <p className="font-medium">{t("gettingStarted.ready.title")}</p>
            <p className="text-sm text-muted-foreground">
              {t("gettingStarted.ready.description")}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={finish}>
            {t("gettingStarted.ready.close")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (hidden)
    return (
      <div
        data-testid="getting-started-folded"
        className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-sm"
      >
        <span className="text-muted-foreground">
          {t("gettingStarted.collapsed", { done, total: required.length })}
        </span>
        <Button variant="ghost" size="sm" onClick={() => fold(false)}>
          {t("gettingStarted.resume")}
          <ArrowRight data-icon="inline-end" />
        </Button>
      </div>
    );

  const demoDone = data.demo.state === "done";
  const running = data.demo.state === "running";
  // Taken away on purpose: the examples are not offered again.
  const removed = data.demo.state === "removed";
  // Nowhere for their replies to go: not offered, rather than left to fail. Examples
  // already loaded stay shown, so that they can still be removed.
  const withoutExamples =
    removed || (data.examples_available === false && !demoDone && !running);
  // One filled button at a time: the next thing to do.
  const next = !data.ai_engine
    ? "engine"
    : !demoDone && !running && !withoutExamples
      ? "demo"
      : "mailbox";

  return (
    <Card data-testid="getting-started" className="border-primary/30">
      <CardHeader className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-1.5">
          <CardTitle role="heading" aria-level={2}>
            {t("gettingStarted.title")}
          </CardTitle>
          <CardDescription>
            {t(
              withoutExamples
                ? "gettingStarted.descriptionWithoutDemo"
                : "gettingStarted.description",
            )}
          </CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="text-sm text-muted-foreground">{progress}</span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("gettingStarted.hideLabel")}
            onClick={() => fold(true)}
          >
            <X data-icon="inline-start" />
            {t("gettingStarted.hide")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Progress
          value={(done / required.length) * 100}
          aria-label={progress}
        />
        <ol className="flex flex-col gap-3">
          <Step
            index={1}
            done={data.ai_engine}
            title={t("gettingStarted.engine.title")}
            action={
              !data.ai_engine && (
                <Button asChild>
                  <Link href="/settings#ai-engine">
                    {t("gettingStarted.engine.action")}
                    <ArrowRight data-icon="inline-end" />
                  </Link>
                </Button>
              )
            }
          >
            <p className="text-sm text-muted-foreground">
              {t(
                data.ai_engine
                  ? "gettingStarted.engine.doneDescription"
                  : "gettingStarted.engine.description",
              )}
            </p>
          </Step>
          <Step
            index={2}
            done={demoDone}
            hidden={withoutExamples}
            title={t("gettingStarted.demo.title")}
            badge={
              !demoDone && (
                <Badge variant="secondary">
                  {t("gettingStarted.optional")}
                </Badge>
              )
            }
            action={
              running ? (
                <p
                  role="status"
                  className="flex items-center gap-2 text-sm font-medium"
                >
                  <Spinner />
                  {t("gettingStarted.demo.running")}
                </p>
              ) : demoDone ? (
                <div className="flex flex-wrap items-center gap-2">
                  <RemoveExamples />
                  <Button asChild variant="outline">
                    <Link href="/cases">
                      {t("gettingStarted.demo.open")}
                      <ArrowRight data-icon="inline-end" />
                    </Link>
                  </Button>
                </div>
              ) : (
                <Button
                  variant={next === "demo" ? "default" : "outline"}
                  disabled={load.isPending}
                  onClick={() => load.mutate()}
                >
                  {load.isPending && <Spinner data-icon="inline-start" />}
                  {t(
                    data.demo.state === "failed"
                      ? "gettingStarted.demo.retry"
                      : data.ai_engine
                        ? "gettingStarted.demo.action"
                        : "gettingStarted.demo.actionWithoutEngine",
                  )}
                </Button>
              )
            }
          >
            <p className="text-sm text-muted-foreground">
              {t(
                running
                  ? data.ai_engine
                    ? "gettingStarted.demo.runningDescription"
                    : "gettingStarted.demo.runningWithoutEngine"
                  : demoDone
                    ? "gettingStarted.demo.doneDescription"
                    : "gettingStarted.demo.description",
              )}
            </p>
            {running && (
              <p className="text-sm text-muted-foreground">
                {t("gettingStarted.demo.progress", { count: data.cases })}
              </p>
            )}
            {!data.ai_engine && !demoDone && !running && (
              <p className="text-sm text-muted-foreground">
                {t("gettingStarted.demo.withoutEngine")}
              </p>
            )}
            {data.demo.state === "failed" && (
              <div role="alert" className="flex flex-col gap-1 text-sm">
                <p className="text-destructive">
                  {data.ai_engine ? (
                    <>
                      {t("gettingStarted.demo.failed")}{" "}
                      <Link
                        className="font-medium underline"
                        href="/settings#ai-engine"
                      >
                        {t("gettingStarted.demo.checkEngine")}
                      </Link>
                    </>
                  ) : (
                    t("gettingStarted.demo.failedWithoutEngine")
                  )}
                </p>
                {data.demo.detail && (
                  <details className="text-muted-foreground">
                    <summary className="cursor-pointer">
                      {t("gettingStarted.demo.detail")}
                    </summary>
                    <p className="mt-1 break-words">{data.demo.detail}</p>
                  </details>
                )}
              </div>
            )}
          </Step>
          <Step
            index={withoutExamples ? 2 : 3}
            done={data.mailbox}
            title={t("gettingStarted.mailbox.title")}
            action={
              !data.mailbox && (
                <Button
                  asChild
                  variant={next === "mailbox" ? "default" : "outline"}
                >
                  <Link href="/mailboxes?new=1">
                    {t("gettingStarted.mailbox.action")}
                    <ArrowRight data-icon="inline-end" />
                  </Link>
                </Button>
              )
            }
          >
            <p className="text-sm text-muted-foreground">
              {t(
                data.mailbox
                  ? "gettingStarted.mailbox.doneDescription"
                  : "gettingStarted.mailbox.description",
              )}
            </p>
          </Step>
        </ol>
      </CardContent>
    </Card>
  );
}
