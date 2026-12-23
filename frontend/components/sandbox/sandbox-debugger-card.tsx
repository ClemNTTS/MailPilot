"use client";

import { AlertTriangle, CheckCircle2, FlaskConical } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "use-intl";

import {
  resultLabel,
  type SandboxRun,
} from "@/components/sandbox/sandbox-model";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { sandboxStepLabel } from "@/lib/case-labels";
import { intlLocale } from "@/lib/i18n";

export function SandboxDebuggerCard({ selected }: { selected?: SandboxRun }) {
  const t = useTranslations();
  const format = useFormatter();
  const locale = intlLocale(useLocale());
  const result = selected?.result_snapshot;

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{t("sandbox.debugger.title")}</CardTitle>
        <CardDescription>
          {selected
            ? t("sandbox.debugger.selected", {
                name: selected.name,
                date: new Date(selected.created_at).toLocaleString(locale),
              })
            : t("sandbox.debugger.empty")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!result ? (
          <div className="grid min-h-80 place-items-center rounded-2xl border border-dashed text-center text-sm text-muted-foreground">
            <div>
              <FlaskConical className="mx-auto mb-3 h-9 w-9 opacity-50" />
              {t("sandbox.debugger.placeholder")}
            </div>
          </div>
        ) : (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">
                  {t("sandbox.debugger.decision")}
                </p>
                <p className="mt-1 font-semibold">
                  {resultLabel(t, result.decision)}
                </p>
              </div>
              <div className="rounded-xl border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">
                  {t("sandbox.debugger.completeness")}
                </p>
                <p className="mt-1 font-semibold">
                  {t("sandbox.debugger.percent", {
                    value: result.completeness,
                  })}
                </p>
              </div>
              <div className="rounded-xl border bg-background/70 p-3">
                <p className="text-xs text-muted-foreground">
                  {t("sandbox.debugger.effects")}
                </p>
                <p className="mt-1 font-semibold text-success">
                  {t("common.none")}
                </p>
              </div>
            </div>
            <Alert
              className={`mb-5 ${
                result.service_mode_used === "simulated"
                  ? "border-primary/30 bg-primary/10"
                  : "border-border bg-muted"
              }`}
            >
              <FlaskConical className="h-4 w-4" />
              <AlertTitle>
                {result.service_mode_used === "simulated"
                  ? t("sandbox.execution.simulated")
                  : t("sandbox.execution.real", {
                      model:
                        result.execution?.model ||
                        t("sandbox.execution.configuredModel"),
                    })}
              </AlertTitle>
              <AlertDescription>
                {t("sandbox.execution.detail", {
                  provider:
                    result.execution?.provider ||
                    t("sandbox.execution.unknownProvider"),
                  duration: Math.round(result.execution?.duration_ms || 0),
                  tokens: result.execution?.tokens || 0,
                })}
              </AlertDescription>
            </Alert>
            {result.prompt_injection_detected && (
              <Alert className="mb-5 border-warning/30 bg-warning/10/90">
                <AlertTriangle className="h-4 w-4 text-warning" />
                <AlertTitle>{t("sandbox.injection.title")}</AlertTitle>
                <AlertDescription>
                  {t("sandbox.injection.description")}
                </AlertDescription>
              </Alert>
            )}
            <Tabs defaultValue="timeline">
              <TabsList>
                <TabsTrigger value="timeline">
                  {t("sandbox.tabs.timeline")}
                </TabsTrigger>
                <TabsTrigger value="values">
                  {t("sandbox.tabs.values")}
                </TabsTrigger>
                <TabsTrigger value="validations">
                  {t("sandbox.tabs.validations")}
                </TabsTrigger>
                <TabsTrigger value="rag">{t("sandbox.tabs.rag")}</TabsTrigger>
                <TabsTrigger value="reply">
                  {t("sandbox.tabs.reply")}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="timeline" className="space-y-3">
                {result.timeline.map((step) => (
                  <div
                    key={step.step}
                    className="flex gap-3 rounded-xl border bg-background/70 p-3"
                  >
                    {step.status === "simulated" ? (
                      <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {step.index}. {sandboxStepLabel(t, step.step)}
                        </p>
                        <Badge variant="outline">
                          {step.status === "simulated"
                            ? t("sandbox.timeline.simulated")
                            : t("sandbox.timeline.done")}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {step.detail}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("sandbox.timeline.timing", {
                          duration: format.number(step.duration_ms || 0, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          }),
                          attempts: step.attempts || 1,
                        })}
                      </p>
                    </div>
                  </div>
                ))}
              </TabsContent>
              <TabsContent value="values" className="space-y-3">
                {result.values.map((value) => (
                  <div
                    key={value.key}
                    className="rounded-xl border bg-background/70 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{value.label}</p>
                      <Badge
                        variant={
                          !value.found
                            ? "secondary"
                            : value.result === "pass"
                              ? "success"
                              : "warning"
                        }
                      >
                        {resultLabel(t, value.result)}
                      </Badge>
                    </div>
                    <p className="mt-2 break-words text-sm">
                      {value.raw_value || t("sandbox.values.none")}
                    </p>
                    {value.found && (
                      // Two different questions: is the value right, and was it
                      // read faithfully? A typo copied to the letter is the latter.
                      <dl className="mt-2 grid gap-1 text-xs text-muted-foreground">
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-medium">
                            {t("sandbox.values.check")}
                          </dt>
                          <dd>
                            {value.explanation || t("sandbox.values.noCheck")}
                          </dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt className="shrink-0 font-medium">
                            {t("sandbox.values.reading")}
                          </dt>
                          <dd>
                            {value.confidence >= 0.95
                              ? t("sandbox.values.exact")
                              : t("sandbox.values.estimated", {
                                  percent: Math.round(value.confidence * 100),
                                })}
                          </dd>
                        </div>
                      </dl>
                    )}
                    {value.source?.excerpt && (
                      <blockquote className="mt-3 border-l-2 pl-3 text-xs text-muted-foreground">
                        {t("sandbox.values.excerpt", {
                          excerpt: value.source.excerpt,
                        })}
                      </blockquote>
                    )}
                  </div>
                ))}
              </TabsContent>
              <TabsContent value="validations" className="space-y-3">
                {result.validations.map((validation) => (
                  <div key={validation.key} className="rounded-xl border p-4">
                    <div className="flex flex-wrap justify-between gap-2">
                      <p className="font-semibold">{validation.label}</p>
                      <Badge variant="outline">
                        {resultLabel(t, validation.result)}
                      </Badge>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {validation.explanation}
                    </p>
                  </div>
                ))}
              </TabsContent>
              <TabsContent value="rag">
                <Alert>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>{result.rag.conclusion}</AlertTitle>
                  <AlertDescription>{t("sandbox.rag.note")}</AlertDescription>
                </Alert>
              </TabsContent>
              <TabsContent value="reply">
                <div className="rounded-xl border bg-background/70 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    {t("sandbox.reply.previewOnly")}
                  </p>
                  <p className="mt-3 font-semibold">
                    {result.reply_preview.subject}
                  </p>
                  <pre className="mt-3 whitespace-pre-wrap font-sans text-sm">
                    {result.reply_preview.body}
                  </pre>
                </div>
              </TabsContent>
            </Tabs>
          </>
        )}
      </CardContent>
    </Card>
  );
}
