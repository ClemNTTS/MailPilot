"use client";

import {
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  Download,
  FileText,
  Play,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "use-intl";

import { Nothing, Row, Section } from "@/components/case/case-section";
import type { Detail } from "@/components/case/types";
import type { CaseMutations } from "@/components/case/use-case-detail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select-native";
import { TabsContent } from "@/components/ui/tabs";
import {
  runStatusLabel,
  stepKeys,
  stepLabel,
  triggerLabel,
} from "@/lib/case-labels";

function StepIcon({ status }: { status: string }) {
  if (status === "completed") return <CircleCheck className="text-success" />;
  if (status === "failed") return <CircleX className="text-destructive" />;
  if (status === "running")
    return <RefreshCw className="animate-spin text-primary" />;
  if (status === "waiting") return <Clock className="text-warning" />;
  return <CircleDashed className="text-muted-foreground" />;
}

export function DocumentsTab({
  data,
  mayGenerate,
  mayDownload,
  busy,
  refresh,
  generate,
  dateTime,
}: {
  data: Detail;
  mayGenerate: boolean;
  mayDownload: boolean;
  busy: boolean;
  refresh: CaseMutations["refresh"];
  generate: CaseMutations["generate"];
  dateTime: (value: string) => string;
}) {
  const t = useTranslations();
  return (
    <TabsContent value="documents">
      <Section
        title={t("cases.detail.documents.title")}
        description={
          mayGenerate
            ? t("cases.detail.documents.descriptionGenerate")
            : t("cases.detail.documents.description")
        }
        action={
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw data-icon="inline-start" />
            {t("common.refresh")}
          </Button>
        }
      >
        {mayGenerate && (
          <NativeSelect
            aria-label={t("cases.detail.documents.generate")}
            className="mb-2 sm:max-w-sm"
            defaultValue=""
            disabled={busy}
            onChange={(event) =>
              event.target.value && generate.mutate(event.target.value)
            }
          >
            <option value="">
              {t("cases.detail.documents.generatePlaceholder")}
            </option>
            {data.templates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.file_type.toUpperCase()})
              </option>
            ))}
          </NativeSelect>
        )}
        {data.documents.length ? (
          data.documents.map((item) => {
            const state = runStatusLabel(t, item.status ?? undefined);
            return (
              <Row key={item.id}>
                <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">
                      {item.filename}
                    </p>
                    <Badge variant={state.tone}>{state.label}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {dateTime(item.created_at)}
                    {item.input_snapshot?.template_version
                      ? ` · ${t("cases.detail.documents.templateVersion", { version: item.input_snapshot.template_version })}`
                      : ""}
                    {item.input_snapshot?.values
                      ? ` · ${t("cases.detail.documents.variables", { count: Object.keys(item.input_snapshot.values).length })}`
                      : ""}
                  </p>
                </div>
                {mayDownload && item.status === "completed" && (
                  <Button asChild variant="outline" size="sm">
                    <a href={item.download_url ?? undefined}>
                      <Download data-icon="inline-start" />
                      {t("common.download")}
                    </a>
                  </Button>
                )}
              </Row>
            );
          })
        ) : (
          <Nothing text={t("cases.detail.documents.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}

export function PipelineTab({
  data,
  mayReprocess,
  busy,
  step,
  setStep,
  retry,
  dateTime,
}: {
  data: Detail;
  mayReprocess: boolean;
  busy: boolean;
  step: string;
  setStep: (value: string) => void;
  retry: CaseMutations["retry"];
  dateTime: (value: string) => string;
}) {
  const t = useTranslations();
  return (
    <TabsContent value="pipeline">
      <Section
        title={t("cases.detail.pipeline.title")}
        description={
          mayReprocess
            ? t("cases.detail.pipeline.descriptionReprocess")
            : t("cases.detail.pipeline.description")
        }
      >
        {mayReprocess && (
          <div className="mb-2 flex flex-wrap gap-2">
            <NativeSelect
              aria-label={t("cases.detail.pipeline.stepToRestart")}
              className="sm:max-w-xs"
              value={step}
              onChange={(event) => setStep(event.target.value)}
            >
              {stepKeys.map((item) => (
                <option key={item} value={item}>
                  {stepLabel(t, item)}
                </option>
              ))}
            </NativeSelect>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => retry.mutate(step)}
            >
              <Play data-icon="inline-start" />
              {t("cases.detail.pipeline.restartStep")}
            </Button>
          </div>
        )}
        {data.pipeline.length ? (
          data.pipeline.map((run) => {
            const state = runStatusLabel(t, run.status);
            return (
              <article key={run.id} className="rounded-lg border">
                <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">
                      {triggerLabel(t, run.trigger)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {run.started_at ? dateTime(run.started_at) : ""}
                    </p>
                  </div>
                  <Badge variant={state.tone}>{state.label}</Badge>
                </div>
                <ol className="grid gap-x-6 px-3 py-1 sm:grid-cols-2">
                  {(run.steps ?? []).map((pipelineStep) => (
                    <li
                      key={pipelineStep.id}
                      className="flex items-center gap-2 py-1.5 [&_svg]:size-4 [&_svg]:shrink-0"
                    >
                      <StepIcon status={pipelineStep.status} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">
                          {stepLabel(t, pipelineStep.name)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {runStatusLabel(t, pipelineStep.status).label}
                          {pipelineStep.attempts > 1
                            ? ` · ${t("cases.detail.pipeline.attempts", { count: pipelineStep.attempts })}`
                            : ""}
                          {pipelineStep.error ? ` · ${pipelineStep.error}` : ""}
                        </p>
                      </div>
                      {mayReprocess && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t(
                            "cases.detail.pipeline.restartNamedStep",
                            {
                              step: stepLabel(t, pipelineStep.name),
                            },
                          )}
                          disabled={busy || pipelineStep.status === "running"}
                          onClick={() => retry.mutate(pipelineStep.name)}
                        >
                          <RefreshCw />
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
              </article>
            );
          })
        ) : (
          <Nothing text={t("cases.detail.pipeline.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}

export function AuditTab({
  data,
  dateTime,
}: {
  data: Detail;
  dateTime: (value: string) => string;
}) {
  const t = useTranslations();
  return (
    <TabsContent value="audit">
      <Section
        title={t("cases.detail.audit.title")}
        description={t("cases.detail.audit.description")}
      >
        {data.audit.length ? (
          <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-border">
            {data.audit.map((item) => (
              <li key={item.id} className="relative flex gap-3">
                <span className="z-10 mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-primary bg-background" />
                <div>
                  <p className="text-sm">{item.message}</p>
                  <p className="text-xs text-muted-foreground">
                    {dateTime(item.created_at)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <Nothing text={t("cases.detail.audit.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}
