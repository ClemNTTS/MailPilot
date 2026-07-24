"use client";

import Link from "next/link";
import { use } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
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
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import { apiJson } from "../../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type CaseValue = {
  field_id: string;
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  value?: {
    id: string;
    display_value?: string;
    confidence: number;
    source_type: string;
    source_excerpt?: string;
    source_page?: number;
  };
};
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
  emails: Array<{
    id: string;
    direction: string;
    sender: string;
    recipients: string[];
    subject: string;
    body_text: string;
    received_at: string;
    send_status?: string;
  }>;
  attachments: Array<{
    id: string;
    filename: string;
    mime_type: string;
    size: number;
    status: string;
    page_count?: number;
    security_reason?: string;
    antivirus_status?: string;
    download_url: string;
  }>;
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
const availableSteps = [
  "ingestion",
  "security",
  "antivirus",
  "text_extraction",
  "classification",
  "structured_extraction",
  "normalization",
  "validation",
  "completeness",
  "decision",
  "automatic_response",
  "rag",
  "review",
  "indexing",
];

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
  const [message, setMessage] = useState<string>();
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalRecipient, setPortalRecipient] = useState("");
  const [portalFields, setPortalFields] = useState<string[]>([]);
  const [portalDocuments, setPortalDocuments] = useState("RIB");
  const [createdPortalUrl, setCreatedPortalUrl] = useState("");
  const detail = useQuery({
    queryKey: ["case-detail", id],
    queryFn: () => apiJson<Detail>(`/api/v1/cases/${id}`),
    refetchInterval: (query) =>
      query.state.data?.pipeline.some((run) =>
        ["queued", "running"].includes(run.status),
      )
        ? 3000
        : false,
  });
  const portalLinks = useQuery({
    queryKey: ["portal-links", id],
    queryFn: () => apiJson<PortalLink[]>(`/api/v1/cases/${id}/portal-links`),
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
      setMessage(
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
      setMessage(`Demande mise en file pour : ${result.fields.join(", ")}.`),
  });
  const retry = useMutation({
    mutationFn: (selected?: string) =>
      apiJson(
        `/api/v1/cases/${id}/pipeline${selected ? `?step=${encodeURIComponent(selected)}` : ""}`,
        { method: "POST" },
      ),
    onSuccess: async (_, selected) => {
      setMessage(
        selected
          ? `Étape « ${selected} » relancée.`
          : "Pipeline complet relancé.",
      );
      await refresh();
    },
  });
  const generate = useMutation({
    mutationFn: (templateId: string) =>
      apiJson(`/api/v1/cases/${id}/generate/${templateId}`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(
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

  if (detail.isPending) return <Skeleton className="h-[40rem] rounded-2xl" />;
  if (!detail.data || detail.error)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {detail.error?.message || "Dossier introuvable."}
        </AlertDescription>
      </Alert>
    );
  const data = detail.data;
  const missing = data.values.filter((item) => item.required && !item.value);
  const busy =
    correct.isPending ||
    requestInfo.isPending ||
    retry.isPending ||
    generate.isPending;
  const error =
    correct.error || requestInfo.error || retry.error || generate.error;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/cases">
          <ArrowLeft />
          Retour aux dossiers
        </Link>
      </Button>
      <PageHeader
        eyebrow={data.case.external_reference}
        title={data.case.title}
        description={`${data.case.sender_name ? `${data.case.sender_name} · ` : ""}${data.case.sender_email} · ${Math.round(data.case.completeness_score)}% complet · risque ${data.case.risk_level}${data.case.current_step ? ` · étape ${data.case.current_step}` : ""}`}
        actions={
          <>
            <Badge
              variant={
                data.case.status === "blocked" || data.case.status === "failed"
                  ? "destructive"
                  : data.case.status === "completed" ||
                      data.case.status === "approved"
                    ? "success"
                    : "secondary"
              }
            >
              {data.case.status}
            </Badge>
            <Button
              disabled={busy || !missing.length}
              onClick={() =>
                requestInfo.mutate(missing.map((item) => item.label))
              }
            >
              <Send />
              Demander un complément
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setPortalRecipient(data.case.sender_email);
                setPortalFields(missing.map((item) => item.key));
                setCreatedPortalUrl("");
                setPortalOpen(true);
              }}
            >
              <Link2 />
              Créer un lien sécurisé
            </Button>
          </>
        }
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="summary">
        <div className="overflow-x-auto pb-1">
          <TabsList className="w-max">
            <TabsTrigger value="summary">Synthèse</TabsTrigger>
            <TabsTrigger value="emails">E-mails</TabsTrigger>
            <TabsTrigger value="attachments">Pièces jointes</TabsTrigger>
            <TabsTrigger value="data">Données</TabsTrigger>
            <TabsTrigger value="validations">Validations</TabsTrigger>
            <TabsTrigger value="procedures">Procédures</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
            <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
            <TabsTrigger value="audit">Audit</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="summary">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardDescription>Complétude</CardDescription>
                <CardTitle className="text-4xl">
                  {Math.round(data.case.completeness_score)}%
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${data.case.completeness_score}%` }}
                  />
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  {missing.length
                    ? `${missing.length} information(s) obligatoire(s) manquante(s).`
                    : "Toutes les informations obligatoires sont présentes."}
                </p>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader className="flex-row items-center justify-between">
                <div>
                  <CardTitle>Revue humaine</CardTitle>
                  <CardDescription>
                    Décisions requises avant validation finale.
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => retry.mutate(undefined)}
                >
                  <RefreshCw />
                  Relancer l’analyse
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.reviews.length ? (
                  data.reviews.map((review) => (
                    <div key={review.id} className="rounded-xl border p-4">
                      <div className="flex items-center justify-between">
                        <p className="font-medium">{review.reason}</p>
                        <Badge
                          variant={
                            review.priority === "high"
                              ? "destructive"
                              : "secondary"
                          }
                        >
                          {review.priority}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {review.status}
                        {review.decision ? ` · ${review.decision}` : ""}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Aucune revue demandée.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="emails">
          <Section
            title="Fil de discussion"
            description="Tous les messages rattachés au même dossier."
          >
            {data.emails.length ? (
              data.emails.map((item) => (
                <article key={item.id} className="rounded-xl border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex gap-3">
                      <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Mail />
                      </div>
                      <div>
                        <p className="font-medium">{item.subject}</p>
                        <p className="text-xs text-muted-foreground">
                          De {item.sender} vers {item.recipients.join(", ")}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant={
                        item.direction === "inbound" ? "secondary" : "default"
                      }
                    >
                      {item.direction === "inbound" ? "Reçu" : "Envoyé"}
                      {item.send_status ? ` · ${item.send_status}` : ""}
                    </Badge>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap text-sm">
                    {item.body_text}
                  </p>
                  <p className="mt-3 text-xs text-muted-foreground">
                    {new Date(item.received_at).toLocaleString("fr-FR")}
                  </p>
                </article>
              ))
            ) : (
              <Empty text="Aucun e-mail rattaché." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="attachments">
          <Section
            title="Pièces jointes"
            description="Les fichiers dangereux restent isolés et ne sont jamais exécutés."
          >
            {data.attachments.length ? (
              data.attachments.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex gap-3">
                    <FileText className="mt-1 size-5 text-primary" />
                    <div>
                      <p className="font-medium">{item.filename}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.mime_type} · {Math.ceil(item.size / 1024)} Ko ·{" "}
                        {item.page_count ?? "?"} page(s) · antivirus{" "}
                        {item.antivirus_status || "non requis"}
                      </p>
                      {item.security_reason && (
                        <p className="mt-1 text-sm text-destructive">
                          Fichier isolé : {item.security_reason}
                        </p>
                      )}
                    </div>
                  </div>
                  {item.status !== "quarantined" && (
                    <Button asChild variant="outline" size="sm">
                      <a href={item.download_url}>
                        <Download />
                        Télécharger
                      </a>
                    </Button>
                  )}
                </div>
              ))
            ) : (
              <Empty text="Aucune pièce jointe." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="data">
          <Section
            title="Données et preuves"
            description="Chaque valeur conserve sa source, son extrait et sa confiance."
          >
            {data.values.map((item) => (
              <div
                key={item.field_id}
                className="grid gap-3 rounded-xl border p-4 sm:grid-cols-[1fr_auto]"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{item.label}</p>
                    {item.required && (
                      <Badge variant="warning">Obligatoire</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-lg">
                    {item.value?.display_value || "Non renseigné"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.value
                      ? `${Math.round(item.value.confidence * 100)}% · source ${item.value.source_type}${item.value.source_page ? ` · page ${item.value.source_page}` : ""}`
                      : "Champ manquant"}
                  </p>
                  {item.value?.source_excerpt && (
                    <blockquote className="mt-3 border-l-2 border-primary/40 pl-3 text-sm italic text-muted-foreground">
                      « {item.value.source_excerpt} »
                    </blockquote>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditing(item);
                    setDraft(item.value?.display_value || "");
                  }}
                >
                  <Pencil />
                  {item.value ? "Corriger" : "Renseigner"}
                </Button>
              </div>
            ))}
          </Section>
        </TabsContent>

        <TabsContent value="validations">
          <Section
            title="Contrôles explicables"
            description="Les décisions sont déterministes lorsque cela est possible."
          >
            {data.validations.length ? (
              data.validations.map((item) => (
                <div key={item.id} className="flex gap-3 rounded-xl border p-4">
                  {item.result === "pass" ? (
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{item.title}</p>
                      <Badge
                        variant={
                          item.result === "pass"
                            ? "success"
                            : item.result === "blocked"
                              ? "destructive"
                              : "warning"
                        }
                      >
                        {item.result}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {item.explanation}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      Confiance {Math.round(item.confidence * 100)}% · sévérité{" "}
                      {item.severity}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <Empty text="Aucun contrôle enregistré." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="procedures">
          <Section
            title="Conclusions et citations"
            description="Une conclusion sans passage probant est explicitement marquée comme insuffisante."
          >
            {data.procedure_citations.length ? (
              data.procedure_citations.map((item) => (
                <article key={item.id} className="rounded-xl border p-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-primary" />
                    <p className="font-medium">{item.conclusion}</p>
                    <Badge
                      variant={
                        item.status === "insufficient_source"
                          ? "warning"
                          : "success"
                      }
                    >
                      {item.status === "insufficient_source"
                        ? "Source insuffisante"
                        : "Source citée"}
                    </Badge>
                  </div>
                  {item.procedure_name && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {item.procedure_name} · version {item.procedure_version}
                      {item.page ? ` · page ${item.page}` : ""} · pertinence{" "}
                      {Math.round(item.score * 100)}%
                    </p>
                  )}
                  {item.excerpt && (
                    <blockquote className="mt-3 rounded-lg bg-muted/50 p-3 text-sm italic">
                      « {item.excerpt} »
                    </blockquote>
                  )}
                </article>
              ))
            ) : (
              <Empty text="L’analyse des procédures n’a pas encore été exécutée." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="documents">
          <Section
            title="Documents générés"
            description="Choisissez un template publié puis suivez la génération asynchrone."
          >
            <div className="mb-4 flex flex-wrap gap-2">
              <NativeSelect
                aria-label="Générer depuis un template"
                defaultValue=""
                disabled={busy}
                onChange={(event) =>
                  event.target.value && generate.mutate(event.target.value)
                }
              >
                <option value="">Choisir un template…</option>
                {data.templates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.file_type.toUpperCase()})
                  </option>
                ))}
              </NativeSelect>
              <Button variant="outline" onClick={() => void refresh()}>
                <RefreshCw />
                Actualiser
              </Button>
            </div>
            {data.documents.length ? (
              data.documents.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border p-4"
                >
                  <div>
                    <p className="font-medium">{item.filename}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.status} ·{" "}
                      {new Date(item.created_at).toLocaleString("fr-FR")}
                      {item.input_snapshot?.template_version
                        ? ` · template v${item.input_snapshot.template_version}`
                        : ""}
                      {item.input_snapshot?.values
                        ? ` · ${Object.keys(item.input_snapshot.values).length} variable(s)`
                        : ""}
                    </p>
                  </div>
                  {item.status === "completed" && (
                    <Button asChild variant="outline" size="sm">
                      <a href={item.download_url}>
                        <Download />
                        Télécharger
                      </a>
                    </Button>
                  )}
                </div>
              ))
            ) : (
              <Empty text="Aucun document généré." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="pipeline">
          <Section
            title="Exécutions du pipeline"
            description="Chaque étape est persistée et relançable sans dupliquer les données ou les e-mails."
          >
            <div className="mb-4 flex flex-wrap gap-2">
              <NativeSelect
                value={step}
                onChange={(event) => setStep(event.target.value)}
              >
                {availableSteps.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </NativeSelect>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => retry.mutate(step)}
              >
                <Play />
                Relancer l’étape
              </Button>
              <Button disabled={busy} onClick={() => retry.mutate(undefined)}>
                <Sparkles />
                Tout relancer
              </Button>
            </div>
            {data.pipeline.length ? (
              data.pipeline.map((run) => (
                <article key={run.id} className="rounded-xl border p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="font-medium">
                        {run.trigger} · {run.status}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(run.started_at).toLocaleString("fr-FR")}
                      </p>
                    </div>
                    <Badge
                      variant={
                        run.status === "completed"
                          ? "success"
                          : run.status === "failed"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {run.status}
                    </Badge>
                  </div>
                  <div className="space-y-2">
                    {run.steps.map((pipelineStep) => (
                      <div
                        key={pipelineStep.id}
                        className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 p-3"
                      >
                        <div>
                          <p className="text-sm font-medium">
                            {pipelineStep.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {pipelineStep.status} · tentative{" "}
                            {pipelineStep.attempts}
                            {pipelineStep.error
                              ? ` · ${pipelineStep.error}`
                              : ""}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || pipelineStep.status === "running"}
                          onClick={() => retry.mutate(pipelineStep.name)}
                        >
                          <RefreshCw />
                        </Button>
                      </div>
                    ))}
                  </div>
                </article>
              ))
            ) : (
              <Empty text="Aucune exécution détaillée." />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="audit">
          <Section
            title="Historique immuable"
            description="Les actions automatiques et humaines importantes sont horodatées."
          >
            <div className="relative space-y-0 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-px before:bg-border">
              {data.audit.map((item) => (
                <div key={item.id} className="relative flex gap-4 pb-5">
                  <div className="z-10 mt-1.5 size-3.5 shrink-0 rounded-full border-2 border-primary bg-background" />
                  <div>
                    <p className="text-sm">{item.message}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {new Date(item.created_at).toLocaleString("fr-FR")}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </TabsContent>
      </Tabs>

      <Dialog open={portalOpen} onOpenChange={setPortalOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Créer un accès externe sécurisé</DialogTitle>
            <DialogDescription>
              Le destinataire ne verra que les champs et documents sélectionnés.
              Le lien expirera après 72 heures ou après sa première utilisation.
            </DialogDescription>
          </DialogHeader>
          {createPortal.error && (
            <Alert variant="destructive">
              <AlertDescription>{createPortal.error.message}</AlertDescription>
            </Alert>
          )}
          {createdPortalUrl ? (
            <Alert>
              <CheckCircle2 className="size-4" />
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
                  <Copy className="size-4" />
                  Copier le lien
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="portal-recipient">
                  Adresse du destinataire
                </Label>
                <Input
                  id="portal-recipient"
                  type="email"
                  value={portalRecipient}
                  onChange={(event) => setPortalRecipient(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Champs autorisés</Label>
                <div className="grid gap-2 rounded-xl border p-3 sm:grid-cols-2">
                  {data.values.map((field) => (
                    <label
                      key={field.key}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={portalFields.includes(field.key)}
                        onChange={(event) =>
                          setPortalFields((current) =>
                            event.target.checked
                              ? [...current, field.key]
                              : current.filter((key) => key !== field.key),
                          )
                        }
                      />
                      {field.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="portal-documents">
                  Documents demandés, séparés par des virgules
                </Label>
                <Input
                  id="portal-documents"
                  value={portalDocuments}
                  onChange={(event) => setPortalDocuments(event.target.value)}
                  placeholder="RIB, extrait Kbis"
                />
              </div>
            </>
          )}
          {portalLinks.data?.length ? (
            <div className="space-y-2 border-t pt-4">
              <Label>Liens précédents</Label>
              {portalLinks.data.slice(0, 5).map((link) => (
                <div
                  key={link.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                >
                  <div>
                    <p>{link.recipient_email}</p>
                    <p className="text-xs text-muted-foreground">
                      {link.status} · {link.use_count}/{link.max_uses}{" "}
                      utilisation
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
                      <Trash2 className="size-4" />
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
                <Link2 className="size-4" />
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
        <DialogContent className="max-w-lg">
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
              <AlertDescription>{correct.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label>Valeur</Label>
            <Input
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Justification</Label>
            <Textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={
                correct.isPending || !draft.trim() || comment.trim().length < 3
              }
              onClick={() => correct.mutate()}
            >
              <Pencil />
              Enregistrer et recalculer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <p className="py-10 text-center text-sm text-muted-foreground">{text}</p>
  );
}
