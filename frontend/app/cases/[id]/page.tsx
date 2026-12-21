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

const matchLabel = (score: number) =>
  score >= 0.5
    ? "passage très proche du dossier"
    : score >= 0.3
      ? "passage proche du dossier"
      : "passage éloigné, à relire";
const dateTime = (value: string) => new Date(value).toLocaleString("fr-FR");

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
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CaseValue>();
  const [draft, setDraft] = useState("");
  const [comment, setComment] = useState(
    "Correction depuis le détail du dossier",
  );
  const [step, setStep] = useState("validation");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [chosenSource, setChosenSource] = useState<string>();
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalRecipient, setPortalRecipient] = useState("");
  const [portalFields, setPortalFields] = useState<string[]>([]);
  const [portalDocuments, setPortalDocuments] = useState("RIB");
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
      if (!editing) throw new Error("Aucun champ sélectionné.");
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
      toast.success(
        "Valeur enregistrée. Les contrôles et la complétude ont été recalculés.",
      );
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
      toast.success(`Demande mise en file pour : ${result.fields.join(", ")}.`),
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
          ? `Étape « ${stepLabel(selected)} » relancée.`
          : "Analyse complète relancée.",
      );
      await refresh();
    },
  });
  const generate = useMutation({
    mutationFn: (templateId: string) =>
      apiJson(`/api/v1/cases/${id}/generate/${templateId}`, { method: "POST" }),
    onSuccess: async () => {
      toast.success(
        "Génération mise en file. Cette page actualise automatiquement son statut.",
      );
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
          {detail.error?.message || "Dossier introuvable."}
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
  const exchange = exchangeState({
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
  const risk = riskLabel(data.case.risk_level);
  const selectedField = data.values.find((item) => item.key === selectedKey);
  const sourceId =
    chosenSource ??
    data.emails.find((item) => item.direction === "inbound")?.id ??
    data.emails[0]?.id ??
    data.attachments.find((item) => item.status !== "quarantined")?.id;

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
          Retour aux dossiers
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
                Relancer l’analyse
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
                Créer un lien sécurisé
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
                Demander un complément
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
          <AlertTitle>Ce dossier attend une décision</AlertTitle>
          <AlertDescription className="min-w-0">
            <ul className="flex flex-col gap-1">
              {openReviews.map((review) => (
                <li key={review.id} className="break-words">
                  {review.reason} ({priorityLabel(review.priority).label})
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
                  Décider dans « À traiter »
                </Link>
              </Button>
            ) : (
              <p className="mt-2 text-muted-foreground">
                En attente de la décision d’une personne autorisée.
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}
      {openProblems.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>
            {openProblems.length > 1
              ? `${openProblems.length} problèmes empêchent de traiter ce dossier`
              : "Un problème empêche de traiter ce dossier"}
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
                Régler dans « À traiter »
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <Card className="mb-4">
        <CardContent className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">État</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge variant={statusTone(data.case.status)}>
                {statusLabel(data.case.status)}
              </Badge>
              <Badge variant={risk.tone}>{risk.label}</Badge>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Complétude</p>
            <div className="mt-1.5 flex items-center gap-3">
              <Progress
                value={Math.max(0, Math.min(data.case.completeness_score, 100))}
                aria-label="Complétude"
              />
              <span className="text-sm font-medium whitespace-nowrap tabular-nums">
                {Math.round(data.case.completeness_score)} %
              </span>
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Champs</p>
            <p className="mt-1 text-sm">
              <span className="font-medium tabular-nums">{missing.length}</span>{" "}
              manquant(s) ·{" "}
              <span className="font-medium tabular-nums">
                {uncertain.length}
              </span>{" "}
              à vérifier
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Contrôles</p>
            <p className="mt-1 text-sm">
              <span className="font-medium tabular-nums">
                {failedChecks.length}
              </span>{" "}
              en alerte sur {data.validations.length}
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
                Échanges avec le correspondant
              </p>
              <p className="mt-0.5 text-sm font-medium">{exchange.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {exchange.detail}
              </p>
              {missing.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  Il manque : {missing.map((item) => item.label).join(", ")}.
                </p>
              )}
              {exchange.next && (
                <p className="mt-1 text-sm font-medium">{exchange.next}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
            <Badge variant={exchange.tone}>
              À qui d’agir : {exchange.turn}
            </Badge>
            <p className="text-xs text-muted-foreground tabular-nums">
              {received.length} reçu(s) · {data.emails.length - received.length}{" "}
              envoyé(s)
            </p>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="data">
        <TabsList>
          <TabsTrigger value="data">Données</TabsTrigger>
          <TabsTrigger value="validations">
            Validations
            {failedChecks.length > 0 && (
              <Badge variant="warning">{failedChecks.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="procedures">Procédures</TabsTrigger>
          <TabsTrigger value="emails">E-mails</TabsTrigger>
          <TabsTrigger value="attachments">Pièces jointes</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
          <TabsTrigger value="audit">Audit</TabsTrigger>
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
            title="Contrôles explicables"
            description="Les décisions sont déterministes lorsque cela est possible."
          >
            {data.validations.length ? (
              data.validations.map((item) => {
                const result = validationLabel(item.result);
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
                        Confiance {Math.round(item.confidence * 100)} % ·
                        sévérité {severityLabel(item.severity)}
                      </p>
                    </div>
                  </Row>
                );
              })
            ) : (
              <Nothing text="Aucun contrôle enregistré." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="procedures">
          <Section
            title="Ce que disent vos procédures internes"
            description="MailPilot a relu vos procédures pour ce dossier. Chaque consigne est suivie du passage qui la justifie, pour que vous puissiez la vérifier."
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
                            ? "Appuyé par une procédure"
                            : "Aucune procédure ne le confirme"}
                        </Badge>
                      </div>
                      {item.excerpt && (
                        <blockquote className="mt-2 border-l-2 pl-3 text-sm text-muted-foreground">
                          « {item.excerpt} »
                        </blockquote>
                      )}
                      {item.procedure_name ? (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Extrait de « {item.procedure_name} », version{" "}
                          {item.procedure_version}
                          {item.page ? `, page ${item.page}` : ""} ·{" "}
                          {matchLabel(item.score)}
                        </p>
                      ) : (
                        !proven && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            À vérifier par vous-même : MailPilot n’a trouvé
                            aucun passage qui en parle.
                          </p>
                        )
                      )}
                    </div>
                  </Row>
                );
              })
            ) : (
              <Nothing text="Aucune procédure interne n’a encore été rapprochée de ce dossier. Ajoutez vos procédures dans Configuration > Procédures." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="emails">
          <Section
            title="Fil de discussion"
            description={`${exchange.title}. Du plus ancien au plus récent.`}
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
                          De {item.sender} vers {item.recipients.join(", ")} ·{" "}
                          {dateTime(item.received_at)}
                        </p>
                      </div>
                      <Badge
                        variant={
                          item.direction === "inbound" ? "secondary" : "outline"
                        }
                      >
                        {item.direction === "inbound"
                          ? "Reçu du correspondant"
                          : item.send_status === "failed" ||
                              item.send_status === "blocked"
                            ? "Non parti"
                            : "Envoyé par MailPilot"}
                      </Badge>
                    </div>
                    <p className="mt-2 text-sm whitespace-pre-wrap">
                      {item.body_text}
                    </p>
                  </article>
                </Row>
              ))
            ) : (
              <Nothing text="Aucun e-mail rattaché." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="attachments">
          <Section
            title="Pièces jointes"
            description="Les fichiers dangereux restent isolés et ne sont jamais exécutés."
          >
            {data.attachments.length ? (
              data.attachments.map((item) => {
                const state = attachmentStatusLabel(item.status);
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
                        {Math.ceil(item.size / 1024)} Ko
                        {item.page_count ? ` · ${item.page_count} page(s)` : ""}
                      </p>
                      {item.security_reason && (
                        <p className="mt-1 text-sm text-destructive">
                          Fichier isolé : {item.security_reason}
                        </p>
                      )}
                    </div>
                    {mayDownload && item.status !== "quarantined" && (
                      <Button asChild variant="outline" size="sm">
                        <a href={item.download_url}>
                          <Download data-icon="inline-start" />
                          Télécharger
                        </a>
                      </Button>
                    )}
                  </Row>
                );
              })
            ) : (
              <Nothing text="Aucune pièce jointe." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="documents">
          <Section
            title="Documents générés"
            description={
              mayGenerate
                ? "Choisissez un template publié puis suivez la génération asynchrone."
                : "Les documents produits pour ce dossier."
            }
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refresh()}
              >
                <RefreshCw data-icon="inline-start" />
                Actualiser
              </Button>
            }
          >
            {mayGenerate && (
              <NativeSelect
                aria-label="Générer depuis un template"
                className="mb-2 sm:max-w-sm"
                defaultValue=""
                disabled={busy}
                onChange={(event) =>
                  event.target.value && generate.mutate(event.target.value)
                }
              >
                <option value="">Générer depuis un template…</option>
                {data.templates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.file_type.toUpperCase()})
                  </option>
                ))}
              </NativeSelect>
            )}
            {data.documents.length ? (
              data.documents.map((item) => {
                const state = runStatusLabel(item.status);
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
                          ? ` · template v${item.input_snapshot.template_version}`
                          : ""}
                        {item.input_snapshot?.values
                          ? ` · ${Object.keys(item.input_snapshot.values).length} variable(s)`
                          : ""}
                      </p>
                    </div>
                    {mayDownload && item.status === "completed" && (
                      <Button asChild variant="outline" size="sm">
                        <a href={item.download_url}>
                          <Download data-icon="inline-start" />
                          Télécharger
                        </a>
                      </Button>
                    )}
                  </Row>
                );
              })
            ) : (
              <Nothing text="Aucun document généré." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="pipeline">
          <Section
            title="Exécutions du pipeline"
            description={
              mayReprocess
                ? "Chaque étape est persistée et relançable sans dupliquer les données ou les e-mails."
                : "Les étapes par lesquelles ce dossier est passé."
            }
          >
            {mayReprocess && (
              <div className="mb-2 flex flex-wrap gap-2">
                <NativeSelect
                  aria-label="Étape à relancer"
                  className="sm:max-w-xs"
                  value={step}
                  onChange={(event) => setStep(event.target.value)}
                >
                  {stepKeys.map((item) => (
                    <option key={item} value={item}>
                      {stepLabel(item)}
                    </option>
                  ))}
                </NativeSelect>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => retry.mutate(step)}
                >
                  <Play data-icon="inline-start" />
                  Relancer l’étape
                </Button>
              </div>
            )}
            {data.pipeline.length ? (
              data.pipeline.map((run) => {
                const state = runStatusLabel(run.status);
                return (
                  <article key={run.id} className="rounded-lg border">
                    <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
                      <div>
                        <p className="text-sm font-medium">
                          {triggerLabel(run.trigger)}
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
                              {stepLabel(pipelineStep.name)}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {runStatusLabel(pipelineStep.status).label}
                              {pipelineStep.attempts > 1
                                ? ` · ${pipelineStep.attempts} tentatives`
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
                              aria-label={`Relancer l’étape ${stepLabel(pipelineStep.name)}`}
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
              <Nothing text="Aucune exécution détaillée." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="audit">
          <Section
            title="Historique immuable"
            description="Les actions automatiques et humaines importantes sont horodatées."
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
              <Nothing text="Aucun événement enregistré." />
            )}
          </Section>
        </TabsContent>
      </Tabs>

      <Dialog open={portalOpen} onOpenChange={setPortalOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Créer un accès externe sécurisé</DialogTitle>
            <DialogDescription>
              Le destinataire ne verra que les champs et documents sélectionnés.
              Le lien expirera après 72 heures ou après sa première utilisation.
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
              <AlertTitle>Lien prêt à envoyer</AlertTitle>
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
                  Copier le lien
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="portal-recipient">
                  Adresse du destinataire
                </FieldLabel>
                <Input
                  id="portal-recipient"
                  type="email"
                  value={portalRecipient}
                  onChange={(event) => setPortalRecipient(event.target.value)}
                />
              </Field>
              <FieldSet>
                <FieldLegend variant="label">Champs autorisés</FieldLegend>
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
                  Documents demandés, séparés par des virgules
                </FieldLabel>
                <Input
                  id="portal-documents"
                  value={portalDocuments}
                  onChange={(event) => setPortalDocuments(event.target.value)}
                  placeholder="RIB, extrait Kbis"
                />
              </Field>
            </FieldGroup>
          )}
          {portalLinks.data?.length ? (
            <div className="flex flex-col gap-2 border-t pt-4">
              <p className="text-sm font-medium">Liens précédents</p>
              {portalLinks.data.slice(0, 5).map((link) => (
                <div
                  key={link.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                >
                  <div>
                    <p>{link.recipient_email}</p>
                    <p className="text-xs text-muted-foreground">
                      {linkStatusLabel(link.status).label} · {link.use_count}/
                      {link.max_uses} utilisation
                    </p>
                  </div>
                  {link.status === "active" && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Révoquer ce lien"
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
                Générer le lien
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
              {editing?.value ? "Corriger" : "Renseigner"} — {editing?.label}
            </DialogTitle>
            <DialogDescription>
              La nouvelle valeur, votre identité et votre commentaire seront
              conservés dans l’audit.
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
              <FieldLabel htmlFor="correction-value">Valeur</FieldLabel>
              <Input
                id="correction-value"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="correction-comment">
                Justification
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
              Enregistrer et recalculer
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
