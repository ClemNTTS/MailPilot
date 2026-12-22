"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  CircleX,
  Copy,
  Download,
  FileText,
  Link2,
  Mail,
  Pencil,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";

import { useLocale, useTranslations } from "use-intl";
import { apiJson, apiList } from "../../api";
import { useCan } from "@/components/session";
import { FieldList } from "@/components/case/field-list";
import { SourceViewer } from "@/components/case/source-viewer";
import type {
  CaseAttachment,
  CaseEmail,
  CaseValue,
} from "@/components/case/types";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  attachmentStatusLabel,
  linkStatusLabel,
  priorityLabel,
  riskLabel,
  runStatusLabel,
  severityLabel,
  stepKeys,
  stepLabel,
  triggerLabel,
  validationLabel,
} from "@/lib/case-labels";
import { exchangeState } from "@/lib/exchange";
import { statusLabel, statusTone } from "@/lib/case-status";
import { intlLocale } from "@/lib/i18n";
import { canDecideCases, canSeeWork, workHref } from "@/lib/work";

type PipelineStep = {
  id: string;
  name: string;
  status: string;
  attempts: number;
  started_at?: string;
  finished_at?: string;
  error?: string;
  metrics: Record<string, unknown>;
};
type Detail = {
  case: {
    external_reference: string;
    title: string;
    sender_email: string;
    sender_name?: string;
    completeness_score: number;
    status: string;
    risk_level: string;
    current_step?: string;
    completed_at?: string;
  };
  emails: CaseEmail[];
  attachments: CaseAttachment[];
  values: CaseValue[];
  validations: Array<{
    id: string;
    title: string;
    explanation: string;
    result: string;
    severity: string;
    confidence: number;
  }>;
  procedure_citations: Array<{
    id: string;
    status: string;
    conclusion: string;
    excerpt?: string;
    page?: number;
    score: number;
    procedure_name?: string;
    procedure_version?: number;
  }>;
  reviews: Array<{
    id: string;
    reason: string;
    priority: string;
    status: string;
    decision?: string;
  }>;
  pipeline: Array<{
    id: string;
    status: string;
    trigger: string;
    started_at: string;
    finished_at?: string;
    error?: string;
    steps: PipelineStep[];
  }>;
  documents: Array<{
    id: string;
    filename: string;
    status: string;
    created_at: string;
    download_url: string;
    input_snapshot?: {
      template_version?: number;
      values?: Record<string, unknown>;
    };
  }>;
  templates: Array<{ id: string; name: string; file_type: string }>;
  audit: Array<{ id: string; created_at: string; message: string }>;
};
type PortalLink = {
  id: string;
  recipient_email: string;
  allowed_field_keys: string[];
  requested_documents: string[];
  expires_at: string;
  max_uses: number;
  use_count: number;
  status: string;
  public_url?: string;
};

/** How close the quoted passage is to the case, as `cases.detail.procedures.origin` names it. */
const matchKey = (score: number) =>
  score >= 0.5 ? "close" : score >= 0.3 ? "near" : "far";

function StepIcon({ status }: { status: string }) {
  if (status === "completed") return <CircleCheck className="text-success" />;
  if (status === "failed") return <CircleX className="text-destructive" />;
  if (status === "running")
    return <RefreshCw className="animate-spin text-primary" />;
  if (status === "waiting") return <Clock className="text-warning" />;
  return <CircleDashed className="text-muted-foreground" />;
}

export default function CaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const dateTime = (value: string) => new Date(value).toLocaleString(locale);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CaseValue>();
  const [draft, setDraft] = useState("");
  const [comment, setComment] = useState(() =>
    t("cases.detail.correction.defaultComment"),
  );
  const [step, setStep] = useState("validation");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [chosenSource, setChosenSource] = useState<string>();
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalRecipient, setPortalRecipient] = useState("");
  const [portalFields, setPortalFields] = useState<string[]>([]);
  const [portalDocuments, setPortalDocuments] = useState(() =>
    t("cases.detail.portal.documentsDefault"),
  );
  const [createdPortalUrl, setCreatedPortalUrl] = useState("");
  const can = useCan();
  const staff = canSeeWork(can);
  const mayDecide = canDecideCases(can);
  const mayContact = can("cases.contact");
  const mayReprocess = can("cases.reprocess");
  const mayDownload = can("cases.download");
  const mayGenerate = can("documents.generate");
  const detail = useQuery({
    queryKey: ["case-detail", id],
    queryFn: () => apiJson<Detail>(`/api/v1/cases/${id}`),
    refetchInterval: (query) =>
      query.state.data?.pipeline.some((run) =>
        ["queued", "running"].includes(run.status),
      )
        ? 3000
        : // Put off because the AI engine is busy: it resumes by itself in minutes.
          query.state.data?.pipeline.some((run) => run.status === "waiting")
          ? 15000
          : false,
  });
  // Problems of this case still to settle, for the banner.
  const problems = useQuery({
    queryKey: ["exceptions", "case", id],
    queryFn: () =>
      apiList<{ id: string; case_id?: string; cause: string }>(
        `/api/v1/exceptions?${new URLSearchParams({
          status: "todo",
          case_id: id,
          page_size: "100",
        })}`,
      ),
    enabled: staff,
    retry: false,
  });
  const portalLinks = useQuery({
    queryKey: ["portal-links", id],
    queryFn: () => apiJson<PortalLink[]>(`/api/v1/cases/${id}/portal-links`),
    enabled: mayContact,
  });
  const refresh = async () =>
    queryClient.invalidateQueries({ queryKey: ["case-detail", id] });
  const correct = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error(t("cases.detail.correction.noField"));
      return apiJson(`/api/v1/cases/${id}/values/${editing.field_id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          display_value: draft,
          source_type: "human",
          comment,
        }),
      });
    },
    onSuccess: async () => {
      setEditing(undefined);
      toast.success(t("cases.detail.toast.valueSaved"));
      await refresh();
    },
  });
  const requestInfo = useMutation({
    mutationFn: (fields: string[]) =>
      apiJson<{ fields: string[] }>(`/api/v1/cases/${id}/request-information`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields }),
      }),
    onSuccess: (result) =>
      toast.success(
        t("cases.detail.toast.requestQueued", {
          fields: result.fields.join(", "),
        }),
      ),
  });
  const retry = useMutation({
    mutationFn: (selected?: string) =>
      apiJson(
        `/api/v1/cases/${id}/pipeline${selected ? `?step=${encodeURIComponent(selected)}` : ""}`,
        { method: "POST" },
      ),
    onSuccess: async (_, selected) => {
      toast.success(
        selected
          ? t("cases.detail.toast.stepRestarted", {
              step: stepLabel(t, selected),
            })
          : t("cases.detail.toast.analysisRestarted"),
      );
      await refresh();
    },
  });
  const generate = useMutation({
    mutationFn: (templateId: string) =>
      apiJson(`/api/v1/cases/${id}/generate/${templateId}`, { method: "POST" }),
    onSuccess: async () => {
      toast.success(t("cases.detail.toast.generationQueued"));
      await refresh();
    },
  });
  const createPortal = useMutation({
    mutationFn: () =>
      apiJson<PortalLink>(`/api/v1/cases/${id}/portal-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipient_email: portalRecipient,
          allowed_field_keys: portalFields,
          requested_documents: portalDocuments
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
          expires_in_hours: 72,
          max_uses: 1,
        }),
      }),
    onSuccess: async (link) => {
      setCreatedPortalUrl(link.public_url || "");
      await queryClient.invalidateQueries({ queryKey: ["portal-links", id] });
    },
  });
  const revokePortal = useMutation({
    mutationFn: (linkId: string) =>
      apiJson<void>(`/api/v1/portal-links/${linkId}`, { method: "DELETE" }),
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: ["portal-links", id] }),
  });

  if (detail.isPending)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-24" />
        <Skeleton className="h-96" />
      </div>
    );
  if (!detail.data || detail.error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>
          {detail.error?.message || t("cases.detail.notFound")}
        </AlertDescription>
      </Alert>
    );
  const data = detail.data;
  const missing = data.values.filter((item) => item.required && !item.value);
  const uncertain = data.values.filter(
    (item) =>
      item.value &&
      item.value.source_type !== "human" &&
      item.value.confidence < 0.85,
  );
  const openReviews = data.reviews.filter((item) => item.status !== "resolved");
  const openProblems = (problems.data ?? []).filter(
    (item) => item.case_id === id,
  );
  const exchange = exchangeState(t, {
    status: data.case.status,
    emails: data.emails,
    missing: missing.length,
    openReview: openReviews.length > 0,
    canDecide: mayDecide,
  });
  const received = data.emails.filter((item) => item.direction === "inbound");
  const failedChecks = data.validations.filter(
    (item) => !["pass", "passed"].includes(item.result),
  );
  const busy =
    correct.isPending ||
    requestInfo.isPending ||
    retry.isPending ||
    generate.isPending;
  const error =
    correct.error || requestInfo.error || retry.error || generate.error;
  const risk = riskLabel(t, data.case.risk_level);
  const selectedField = data.values.find((item) => item.key === selectedKey);
  const sourceId =
    chosenSource ??
    data.emails.find((item) => item.direction === "inbound")?.id ??
    data.emails[0]?.id ??
    data.attachments.find((item) => item.status !== "quarantined")?.id;

  const figure = (chunks: React.ReactNode) => (
    <span className="font-medium tabular-nums">{chunks}</span>
  );

  function selectField(field: CaseValue) {
    setSelectedKey(field.key);
    const source =
      field.value?.source_attachment_id ?? field.value?.source_email_id;
    if (source) setChosenSource(source);
  }
  function editField(field: CaseValue) {
    setEditing(field);
    setDraft(field.value?.display_value || "");
  }

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2.5">
        <Link href="/cases">
          <ArrowLeft data-icon="inline-start" />
          {t("cases.detail.back")}
        </Link>
      </Button>
      <PageHeader
        title={data.case.title}
        description={`${data.case.external_reference} · ${data.case.sender_name ? `${data.case.sender_name} · ` : ""}${data.case.sender_email}`}
        actions={
          <>
            {mayReprocess && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => retry.mutate(undefined)}
              >
                <RefreshCw data-icon="inline-start" />
                {t("cases.detail.actions.reanalyse")}
              </Button>
            )}
            {mayContact && (
              <Button
                variant="outline"
                onClick={() => {
                  setPortalRecipient(data.case.sender_email);
                  setPortalFields(missing.map((item) => item.key));
                  setCreatedPortalUrl("");
                  setPortalOpen(true);
                }}
              >
                <Link2 data-icon="inline-start" />
                {t("cases.detail.actions.createLink")}
              </Button>
            )}
            {mayContact && (
              <Button
                disabled={busy || !missing.length}
                onClick={() =>
                  requestInfo.mutate(missing.map((item) => item.label))
                }
              >
                <Send data-icon="inline-start" />
                {t("cases.detail.actions.requestInformation")}
              </Button>
            )}
          </>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <CircleAlert />
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      {openReviews.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>{t("cases.detail.decision.title")}</AlertTitle>
          <AlertDescription className="min-w-0">
            <ul className="flex flex-col gap-1">
              {openReviews.map((review) => (
                <li key={review.id} className="break-words">
                  {review.reason} ({priorityLabel(t, review.priority).label})
                </li>
              ))}
            </ul>
            {mayDecide && staff ? (
              <Button asChild variant="outline" size="sm" className="mt-2">
                <Link
                  href={workHref("decisions", {
                    q: data.case.external_reference,
                  })}
                >
                  {t("cases.detail.decision.decide")}
                </Link>
              </Button>
            ) : (
              <p className="mt-2 text-muted-foreground">
                {t("cases.detail.decision.waiting")}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}
      {openProblems.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>
            {t("cases.detail.problems.title", { count: openProblems.length })}
          </AlertTitle>
          <AlertDescription className="min-w-0">
            <ul className="flex flex-col gap-1">
              {openProblems.map((problem) => (
                <li key={problem.id} className="break-words">
                  {problem.cause}
                </li>
              ))}
            </ul>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link
                href={workHref("problems", {
                  q: data.case.external_reference,
                })}
              >
                {t("cases.detail.problems.settle")}
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.state")}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge variant={statusTone(data.case.status)}>
                {statusLabel(t, data.case.status)}
              </Badge>
              <Badge variant={risk.tone}>{risk.label}</Badge>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.completeness")}
            </p>
            <div className="mt-1.5 flex items-center gap-3">
              <Progress
                value={Math.max(0, Math.min(data.case.completeness_score, 100))}
                aria-label={t("cases.completeness")}
              />
              <span className="text-sm font-medium whitespace-nowrap tabular-nums">
                {t("cases.percent", {
                  value: Math.round(data.case.completeness_score),
                })}
              </span>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.fields")}
            </p>
            <p className="mt-1 text-sm">
              {t.rich("cases.detail.summary.fieldCounts", {
                missing: missing.length,
                uncertain: uncertain.length,
                n: figure,
              })}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {t("cases.detail.summary.checks")}
            </p>
            <p className="mt-1 text-sm">
              {t.rich("cases.detail.summary.checkCounts", {
                failed: failedChecks.length,
                total: data.validations.length,
                n: figure,
              })}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 gap-3">
            <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {t("cases.detail.exchange.title")}
              </p>
              <p className="mt-0.5 text-sm font-medium">{exchange.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {exchange.detail}
              </p>
              {missing.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("cases.detail.exchange.missing", {
                    fields: missing.map((item) => item.label).join(", "),
                  })}
                </p>
              )}
              {exchange.next && (
                <p className="mt-1 text-sm font-medium">{exchange.next}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
            <Badge variant={exchange.tone}>
              {t("cases.detail.exchange.turn", { turn: exchange.turn })}
            </Badge>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("cases.detail.exchange.counts", {
                received: received.length,
                sent: data.emails.length - received.length,
              })}
            </p>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="data">
        <TabsList>
          <TabsTrigger value="data">{t("cases.detail.tabs.data")}</TabsTrigger>
          <TabsTrigger value="validations">
            {t("cases.detail.tabs.validations")}
            {failedChecks.length > 0 && (
              <Badge variant="warning">{failedChecks.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="procedures">
            {t("cases.detail.tabs.procedures")}
          </TabsTrigger>
          <TabsTrigger value="emails">
            {t("cases.detail.tabs.emails")}
          </TabsTrigger>
          <TabsTrigger value="attachments">
            {t("cases.detail.tabs.attachments")}
          </TabsTrigger>
          <TabsTrigger value="documents">
            {t("cases.detail.tabs.documents")}
          </TabsTrigger>
          <TabsTrigger value="pipeline">
            {t("cases.detail.tabs.pipeline")}
          </TabsTrigger>
          <TabsTrigger value="audit">
            {t("cases.detail.tabs.audit")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="data">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <SourceViewer
              emails={data.emails}
              attachments={data.attachments}
              canDownload={mayDownload}
              sourceId={sourceId}
              onSourceChange={setChosenSource}
              field={selectedField}
            />
            <FieldList
              values={data.values}
              selectedKey={selectedKey}
              onSelect={selectField}
              onEdit={can("cases.edit") ? editField : undefined}
            />
          </div>
        </TabsContent>

        <TabsContent value="validations">
          <Section
            title={t("cases.detail.validations.title")}
            description={t("cases.detail.validations.description")}
          >
            {data.validations.length ? (
              data.validations.map((item) => {
                const result = validationLabel(t, item.result);
                return (
                  <Row key={item.id}>
                    {result.tone === "success" ? (
                      <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" />
                    ) : (
                      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">{item.title}</p>
                        <Badge variant={result.tone}>{result.label}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {item.explanation}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("cases.detail.validations.meta", {
                          confidence: Math.round(item.confidence * 100),
                          severity: severityLabel(t, item.severity),
                        })}
                      </p>
                    </div>
                  </Row>
                );
              })
            ) : (
              <Nothing text={t("cases.detail.validations.empty")} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="procedures">
          <Section
            title={t("cases.detail.procedures.title")}
            description={t("cases.detail.procedures.description")}
          >
            {data.procedure_citations.length ? (
              data.procedure_citations.map((item) => {
                const proven = item.status !== "insufficient_source";
                return (
                  <Row key={item.id}>
                    <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">{item.conclusion}</p>
                        <Badge variant={proven ? "success" : "warning"}>
                          {proven
                            ? t("cases.detail.procedures.proven")
                            : t("cases.detail.procedures.unproven")}
                        </Badge>
                      </div>
                      {item.excerpt && (
                        <blockquote className="mt-2 border-l-2 pl-3 text-sm text-muted-foreground">
                          {t("cases.detail.procedures.quoted", {
                            text: item.excerpt,
                          })}
                        </blockquote>
                      )}
                      {item.procedure_name ? (
                        <p className="mt-2 text-xs text-muted-foreground">
                          {t("cases.detail.procedures.origin", {
                            name: item.procedure_name,
                            version: item.procedure_version ?? "",
                            page: item.page ?? 0,
                            match: matchKey(item.score),
                          })}
                        </p>
                      ) : (
                        !proven && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            {t("cases.detail.procedures.checkYourself")}
                          </p>
                        )
                      )}
                    </div>
                  </Row>
                );
              })
            ) : (
              <Nothing text={t("cases.detail.procedures.empty")} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="emails">
          <Section
            title={t("cases.detail.emails.title")}
            description={t("cases.detail.emails.description", {
              state: exchange.title,
            })}
          >
            {data.emails.length ? (
              data.emails.map((item) => (
                <Row key={item.id}>
                  <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <article className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{item.subject}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("cases.detail.emails.route", {
                            sender: item.sender,
                            recipients: item.recipients.join(", "),
                            date: dateTime(item.received_at),
                          })}
                        </p>
                      </div>
                      <Badge
                        variant={
                          item.direction === "inbound" ? "secondary" : "outline"
                        }
                      >
                        {item.direction === "inbound"
                          ? t("cases.detail.emails.inbound")
                          : item.send_status === "failed" ||
                              item.send_status === "blocked"
                            ? t("cases.detail.emails.notSent")
                            : t("cases.detail.emails.outbound")}
                      </Badge>
                    </div>
                    <p className="mt-2 text-sm whitespace-pre-wrap">
                      {item.body_text}
                    </p>
                  </article>
                </Row>
              ))
            ) : (
              <Nothing text={t("cases.detail.emails.empty")} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="attachments">
          <Section
            title={t("cases.detail.attachments.title")}
            description={t("cases.detail.attachments.description")}
          >
            {data.attachments.length ? (
              data.attachments.map((item) => {
                const state = attachmentStatusLabel(t, item.status);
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
                        {t("cases.detail.attachments.size", {
                          size: Math.ceil(item.size / 1024),
                        })}
                        {item.page_count
                          ? ` · ${t("cases.detail.attachments.pages", { count: item.page_count })}`
                          : ""}
                      </p>
                      {item.security_reason && (
                        <p className="mt-1 text-sm text-destructive">
                          {t("cases.detail.attachments.quarantined", {
                            reason: item.security_reason,
                          })}
                        </p>
                      )}
                    </div>
                    {mayDownload && item.status !== "quarantined" && (
                      <Button asChild variant="outline" size="sm">
                        <a href={item.download_url}>
                          <Download data-icon="inline-start" />
                          {t("common.download")}
                        </a>
                      </Button>
                    )}
                  </Row>
                );
              })
            ) : (
              <Nothing text={t("cases.detail.attachments.empty")} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="documents">
          <Section
            title={t("cases.detail.documents.title")}
            description={
              mayGenerate
                ? t("cases.detail.documents.descriptionGenerate")
                : t("cases.detail.documents.description")
            }
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refresh()}
              >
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
                const state = runStatusLabel(t, item.status);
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
                        <a href={item.download_url}>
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
                          {dateTime(run.started_at)}
                        </p>
                      </div>
                      <Badge variant={state.tone}>{state.label}</Badge>
                    </div>
                    <ol className="grid gap-x-6 px-3 py-1 sm:grid-cols-2">
                      {run.steps.map((pipelineStep) => (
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
                              {pipelineStep.error
                                ? ` · ${pipelineStep.error}`
                                : ""}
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
                              disabled={
                                busy || pipelineStep.status === "running"
                              }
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
      </Tabs>

      <Dialog open={portalOpen} onOpenChange={setPortalOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("cases.detail.portal.title")}</DialogTitle>
            <DialogDescription>
              {t("cases.detail.portal.description")}
            </DialogDescription>
          </DialogHeader>
          {createPortal.error && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertDescription>{createPortal.error.message}</AlertDescription>
            </Alert>
          )}
          {createdPortalUrl ? (
            <Alert>
              <CircleCheck />
              <AlertTitle>{t("cases.detail.portal.ready")}</AlertTitle>
              <AlertDescription>
                <span className="block break-all">{createdPortalUrl}</span>
                <Button
                  className="mt-3"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    navigator.clipboard.writeText(createdPortalUrl)
                  }
                >
                  <Copy data-icon="inline-start" />
                  {t("cases.detail.portal.copyLink")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="portal-recipient">
                  {t("cases.detail.portal.recipient")}
                </FieldLabel>
                <Input
                  id="portal-recipient"
                  type="email"
                  value={portalRecipient}
                  onChange={(event) => setPortalRecipient(event.target.value)}
                />
              </Field>
              <FieldSet>
                <FieldLegend variant="label">
                  {t("cases.detail.portal.allowedFields")}
                </FieldLegend>
                <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                  {data.values.map((field) => (
                    <Field key={field.key} orientation="horizontal">
                      <Checkbox
                        id={`portal-field-${field.key}`}
                        checked={portalFields.includes(field.key)}
                        onCheckedChange={(checked) =>
                          setPortalFields((current) =>
                            checked === true
                              ? [...current, field.key]
                              : current.filter((key) => key !== field.key),
                          )
                        }
                      />
                      <FieldLabel
                        htmlFor={`portal-field-${field.key}`}
                        className="font-normal"
                      >
                        {field.label}
                      </FieldLabel>
                    </Field>
                  ))}
                </div>
              </FieldSet>
              <Field>
                <FieldLabel htmlFor="portal-documents">
                  {t("cases.detail.portal.documents")}
                </FieldLabel>
                <Input
                  id="portal-documents"
                  value={portalDocuments}
                  onChange={(event) => setPortalDocuments(event.target.value)}
                  placeholder={t("cases.detail.portal.documentsPlaceholder")}
                />
              </Field>
            </FieldGroup>
          )}
          {portalLinks.data?.length ? (
            <div className="flex flex-col gap-2 border-t pt-4">
              <p className="text-sm font-medium">
                {t("cases.detail.portal.previousLinks")}
              </p>
              {portalLinks.data.slice(0, 5).map((link) => (
                <div
                  key={link.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                >
                  <div>
                    <p>{link.recipient_email}</p>
                    <p className="text-xs text-muted-foreground">
                      {linkStatusLabel(t, link.status).label} ·{" "}
                      {t("cases.detail.portal.uses", {
                        used: link.use_count,
                        max: link.max_uses,
                      })}
                    </p>
                  </div>
                  {link.status === "active" && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("cases.detail.portal.revoke")}
                      disabled={revokePortal.isPending}
                      onClick={() => revokePortal.mutate(link.id)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          {!createdPortalUrl && (
            <DialogFooter>
              <Button
                disabled={
                  createPortal.isPending ||
                  !portalRecipient ||
                  (!portalFields.length && !portalDocuments.trim())
                }
                onClick={() => createPortal.mutate()}
              >
                <Link2 data-icon="inline-start" />
                {t("cases.detail.portal.generate")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(undefined)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing?.value
                ? t("cases.detail.correction.titleCorrect", {
                    label: editing.label,
                  })
                : t("cases.detail.correction.titleFill", {
                    label: editing?.label ?? "",
                  })}
            </DialogTitle>
            <DialogDescription>
              {t("cases.detail.correction.description")}
            </DialogDescription>
          </DialogHeader>
          {correct.error && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertDescription>{correct.error.message}</AlertDescription>
            </Alert>
          )}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="correction-value">
                {t("cases.detail.correction.value")}
              </FieldLabel>
              <Input
                id="correction-value"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="correction-comment">
                {t("cases.detail.correction.justification")}
              </FieldLabel>
              <Textarea
                id="correction-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              disabled={
                correct.isPending || !draft.trim() || comment.trim().length < 3
              }
              onClick={() => correct.mutate()}
            >
              <Pencil data-icon="inline-start" />
              {t("cases.detail.correction.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">{children}</CardContent>
    </Card>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border p-3">
      {children}
    </div>
  );
}

function Nothing({ text }: { text: string }) {
  return (
    <p className="py-8 text-center text-sm text-muted-foreground">{text}</p>
  );
}
