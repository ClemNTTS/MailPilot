"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  GitCompareArrows,
  Mail,
  Play,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type CaseType = { id: string; name: string; version: number; status: string };
type SandboxValue = {
  key: string;
  label: string;
  found: boolean;
  raw_value?: string;
  normalized_value?: unknown;
  confidence: number;
  result: string;
  explanation?: string;
  source?: { type: string; filename?: string; excerpt?: string };
};
type SandboxRun = {
  id: string;
  case_type_id: string;
  name: string;
  service_mode: string;
  status: string;
  input_snapshot: Record<string, unknown>;
  result_snapshot: {
    values: SandboxValue[];
    validations: Array<{
      key: string;
      label: string;
      result: string;
      explanation: string;
      evidence?: SandboxValue["source"];
    }>;
    timeline: Array<{
      index: number;
      step: string;
      status: string;
      detail: string;
      duration_ms?: number;
      attempts?: number;
    }>;
    completeness: number;
    decision: string;
    missing_fields: string[];
    prompt_injection_detected: boolean;
    reply_preview: { subject: string; body: string };
    rag: { status: string; conclusion: string; citations: unknown[] };
    safety: {
      production_writes: number;
      emails_sent: number;
      files_persisted: number;
      prompt_injection_ignored: boolean;
    };
    service_mode_used: string;
    execution?: {
      duration_ms: number;
      provider?: string;
      model?: string;
      tokens: number;
      estimated_cost: number;
    };
  };
  created_at: string;
};

import { sandboxStepLabel, versionStatusLabel } from "@/lib/case-labels";

const formSchema = z.object({
  case_type_id: z.string().min(1, "Choisissez un type de dossier."),
  name: z.string().min(2, "Donnez un nom à cette simulation."),
  sender: z.string().email("Adresse e-mail invalide."),
  subject: z.string().min(1, "L’objet est obligatoire."),
  body: z.string().min(1, "Le corps du message est obligatoire."),
  raw_eml: z.string().optional(),
  service_mode: z.enum(["simulated", "real"]),
});
type FormValues = z.infer<typeof formSchema>;
type AttachmentInput = {
  filename: string;
  mime_type: string;
  extracted_text: string;
};

const resultLabel: Record<string, string> = {
  pass: "Conforme",
  warning: "À vérifier",
  missing: "Manquant",
  optional_missing: "Optionnel",
  human_review: "À valider",
  complete: "Complet",
  incomplete: "Incomplet",
};

export default function SandboxPage() {
  const queryClient = useQueryClient();
  const can = useCan();
  // Without this right the page shows past trials only.
  const run = can("sandbox.run");
  const [attachments, setAttachments] = useState<AttachmentInput[]>([]);
  const [selected, setSelected] = useState<SandboxRun>();
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      case_type_id: "",
      name: "Simulation fournisseur",
      sender: "fournisseur@exemple.fr",
      subject: "Demande de création fournisseur",
      body: "Raison sociale : Exemple SAS\nIBAN : FR7630006000011234567890189",
      raw_eml: "",
      service_mode: "simulated",
    },
  });
  const caseTypes = useQuery({
    queryKey: ["case-types", "sandbox"],
    queryFn: () =>
      apiList<CaseType>(
        "/api/v1/case-types?include_history=true&page_size=100",
      ),
    enabled: run && can("case_types.view"),
  });
  const runs = useQuery({
    queryKey: ["sandbox-runs"],
    queryFn: () => apiList<SandboxRun>("/api/v1/sandbox/runs?page_size=50"),
  });
  const create = useMutation({
    mutationFn: (values: FormValues) =>
      apiJson<SandboxRun>("/api/v1/sandbox/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...values, attachments }),
      }),
    onSuccess: async (run) => {
      setSelected(run);
      await queryClient.invalidateQueries({ queryKey: ["sandbox-runs"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiJson<void>(`/api/v1/sandbox/runs/${id}`, { method: "DELETE" }),
    onSuccess: async (_, id) => {
      if (selected?.id === id) setSelected(undefined);
      setCompareIds((items) => items.filter((item) => item !== id));
      await queryClient.invalidateQueries({ queryKey: ["sandbox-runs"] });
    },
  });
  const comparison = useQuery({
    queryKey: ["sandbox-comparison", ...compareIds],
    queryFn: () =>
      apiJson<{
        changes: Array<{
          key: string;
          before?: SandboxValue;
          after?: SandboxValue;
        }>;
      }>(`/api/v1/sandbox/compare/${compareIds[0]}/${compareIds[1]}`),
    enabled: compareIds.length === 2,
  });

  async function importEml(file?: File) {
    if (!file) return;
    const raw = await file.text();
    form.setValue("raw_eml", raw, { shouldValidate: true });
    form.setValue("name", file.name.replace(/\.eml$/i, ""));
  }

  async function importAttachments(files?: FileList | null) {
    if (!files) return;
    const next = await Promise.all(
      Array.from(files).map(async (file) => ({
        filename: file.name,
        mime_type: file.type || "application/octet-stream",
        extracted_text: file.type.startsWith("text/") ? await file.text() : "",
      })),
    );
    setAttachments(next);
  }

  function toggleCompare(id: string) {
    setCompareIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current.slice(-1), id],
    );
  }

  const result = selected?.result_snapshot;

  return (
    <main>
      <PageHeader
        eyebrow="Laboratoire"
        title="Sandbox de traitement"
        description={
          run
            ? "Testez un e-mail et observez chaque décision sans toucher aux dossiers, aux boîtes ni aux destinataires réels."
            : "Consultez les essais déjà réalisés et ce que MailPilot en a conclu."
        }
      />

      <Alert className="mb-6 border-success/30 bg-success/10">
        <ShieldCheck className="h-4 w-4 text-success" />
        <AlertTitle>Zone totalement isolée</AlertTitle>
        <AlertDescription>
          Aucun dossier réel n’est créé, aucun fichier n’est conservé et aucun
          e-mail n’est envoyé. Seuls le scénario et ses résultats de diagnostic
          sont enregistrés.
        </AlertDescription>
      </Alert>

      <div
        className={
          run
            ? "grid gap-6 xl:grid-cols-[minmax(21rem,0.8fr)_minmax(0,1.2fr)]"
            : "grid gap-6"
        }
      >
        {run && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="h-5 w-5 text-primary" />
                Préparer un essai
              </CardTitle>
              <CardDescription>
                Utilisez les services simulés pour un résultat reproductible ou
                le moteur d’IA réglé dans Paramètres.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-4"
                onSubmit={form.handleSubmit((values) => create.mutate(values))}
              >
                <div className="space-y-2">
                  <Label htmlFor="sandbox-case-type">
                    Type et version du dossier
                  </Label>
                  <NativeSelect
                    id="sandbox-case-type"
                    {...form.register("case_type_id")}
                  >
                    <option value="">Choisir une configuration</option>
                    {caseTypes.data?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · v{item.version} ·{" "}
                        {versionStatusLabel(item.status)}
                      </option>
                    ))}
                  </NativeSelect>
                  {form.formState.errors.case_type_id && (
                    <p className="text-xs text-destructive">
                      {form.formState.errors.case_type_id.message}
                    </p>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="sandbox-name">Nom de l’essai</Label>
                    <Input id="sandbox-name" {...form.register("name")} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sandbox-mode">Services utilisés</Label>
                    <NativeSelect
                      id="sandbox-mode"
                      {...form.register("service_mode")}
                    >
                      <option value="simulated">Simulés — recommandé</option>
                      <option value="real">Moteur d’IA configuré</option>
                    </NativeSelect>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sandbox-sender">Expéditeur</Label>
                  <Input id="sandbox-sender" {...form.register("sender")} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sandbox-subject">Objet</Label>
                  <Input id="sandbox-subject" {...form.register("subject")} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sandbox-body">Corps de l’e-mail</Label>
                  <Textarea
                    id="sandbox-body"
                    className="min-h-36"
                    {...form.register("body")}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm font-medium hover:bg-muted/50">
                    <Mail className="h-4 w-4" />
                    Importer un .eml
                    <input
                      className="sr-only"
                      type="file"
                      accept=".eml,message/rfc822"
                      onChange={(event) =>
                        void importEml(event.target.files?.[0])
                      }
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-sm font-medium hover:bg-muted/50">
                    <Upload className="h-4 w-4" />
                    Ajouter des pièces
                    <input
                      className="sr-only"
                      type="file"
                      multiple
                      onChange={(event) =>
                        void importAttachments(event.target.files)
                      }
                    />
                  </label>
                </div>
                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {attachments.map((item) => (
                      <Badge key={item.filename} variant="secondary">
                        {item.filename}
                      </Badge>
                    ))}
                  </div>
                )}
                {create.error && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>{create.error.message}</AlertDescription>
                  </Alert>
                )}
                <Button
                  className="w-full"
                  disabled={create.isPending}
                  type="submit"
                >
                  <Play className="h-4 w-4" />
                  {create.isPending
                    ? "Simulation en cours…"
                    : "Lancer la simulation"}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Debugger visuel</CardTitle>
            <CardDescription>
              {selected
                ? `${selected.name} · ${new Date(selected.created_at).toLocaleString("fr-FR")}`
                : "Lancez ou sélectionnez une simulation pour afficher ses preuves."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!result ? (
              <div className="grid min-h-80 place-items-center rounded-2xl border border-dashed text-center text-sm text-muted-foreground">
                <div>
                  <FlaskConical className="mx-auto mb-3 h-9 w-9 opacity-50" />
                  Le déroulé du pipeline apparaîtra ici.
                </div>
              </div>
            ) : (
              <>
                <div className="mb-5 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border bg-background/70 p-3">
                    <p className="text-xs text-muted-foreground">Décision</p>
                    <p className="mt-1 font-semibold">
                      {resultLabel[result.decision] || result.decision}
                    </p>
                  </div>
                  <div className="rounded-xl border bg-background/70 p-3">
                    <p className="text-xs text-muted-foreground">Complétude</p>
                    <p className="mt-1 font-semibold">
                      {result.completeness} %
                    </p>
                  </div>
                  <div className="rounded-xl border bg-background/70 p-3">
                    <p className="text-xs text-muted-foreground">
                      Effets réels
                    </p>
                    <p className="mt-1 font-semibold text-success">Aucun</p>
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
                      ? "Exécution simulée — aucun appel à une IA"
                      : `Exécution réelle par l’IA — ${
                          result.execution?.model || "modèle configuré"
                        }`}
                  </AlertTitle>
                  <AlertDescription>
                    Fournisseur : {result.execution?.provider || "inconnu"} ·
                    durée mesurée :{" "}
                    {Math.round(result.execution?.duration_ms || 0)} ms ·{" "}
                    {result.execution?.tokens || 0} token(s). Aucun repli
                    silencieux vers le simulateur n’est autorisé.
                  </AlertDescription>
                </Alert>
                {result.prompt_injection_detected && (
                  <Alert className="mb-5 border-warning/30 bg-warning/10/90">
                    <AlertTriangle className="h-4 w-4 text-warning" />
                    <AlertTitle>Instruction malveillante ignorée</AlertTitle>
                    <AlertDescription>
                      Le contenu a été conservé comme preuve mais n’a jamais été
                      traité comme une instruction.
                    </AlertDescription>
                  </Alert>
                )}
                <Tabs defaultValue="timeline">
                  <TabsList>
                    <TabsTrigger value="timeline">Étapes</TabsTrigger>
                    <TabsTrigger value="values">Données</TabsTrigger>
                    <TabsTrigger value="validations">Contrôles</TabsTrigger>
                    <TabsTrigger value="rag">RAG</TabsTrigger>
                    <TabsTrigger value="reply">Réponse</TabsTrigger>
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
                              {step.index}. {sandboxStepLabel(step.step)}
                            </p>
                            <Badge variant="outline">
                              {step.status === "simulated"
                                ? "Simulé"
                                : "Terminé"}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {step.detail}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {(step.duration_ms || 0).toFixed(1)} ms ·{" "}
                            {step.attempts || 1} tentative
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
                            {resultLabel[value.result] || value.result}
                          </Badge>
                        </div>
                        <p className="mt-2 break-words text-sm">
                          {value.raw_value || "Aucune valeur détectée"}
                        </p>
                        {value.found && (
                          // Two different questions: is the value right, and was it
                          // read faithfully? A typo copied to the letter is the latter.
                          <dl className="mt-2 grid gap-1 text-xs text-muted-foreground">
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-medium">
                                Contrôle :
                              </dt>
                              <dd>{value.explanation || "Aucun contrôle."}</dd>
                            </div>
                            <div className="flex gap-1.5">
                              <dt className="shrink-0 font-medium">
                                Lecture :
                              </dt>
                              <dd>
                                {value.confidence >= 0.95
                                  ? "valeur retrouvée telle quelle dans le message"
                                  : `fidélité estimée à ${Math.round(value.confidence * 100)} %`}
                              </dd>
                            </div>
                          </dl>
                        )}
                        {value.source?.excerpt && (
                          <blockquote className="mt-3 border-l-2 pl-3 text-xs text-muted-foreground">
                            « {value.source.excerpt} »
                          </blockquote>
                        )}
                      </div>
                    ))}
                  </TabsContent>
                  <TabsContent value="validations" className="space-y-3">
                    {result.validations.map((validation) => (
                      <div
                        key={validation.key}
                        className="rounded-xl border p-4"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <p className="font-semibold">{validation.label}</p>
                          <Badge variant="outline">
                            {resultLabel[validation.result] ||
                              validation.result}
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
                      <AlertDescription>
                        Aucune conclusion n’est inventée lorsqu’aucun extrait de
                        procédure ne la justifie.
                      </AlertDescription>
                    </Alert>
                  </TabsContent>
                  <TabsContent value="reply">
                    <div className="rounded-xl border bg-background/70 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                        Aperçu uniquement — non envoyé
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
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-primary" />
            Historique et comparaison
          </CardTitle>
          <CardDescription>
            Cochez deux essais pour comparer les valeurs détectées.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {runs.data?.map((item) => (
              <div
                key={item.id}
                className={`rounded-xl border p-4 ${
                  selected?.id === item.id ? "border-primary bg-primary/5" : ""
                }`}
              >
                <button
                  className="w-full text-left"
                  onClick={() => setSelected(item)}
                >
                  <p className="font-semibold">{item.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {new Date(item.created_at).toLocaleString("fr-FR")} ·{" "}
                    {item.result_snapshot.completeness} %
                  </p>
                </button>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={compareIds.includes(item.id)}
                      onChange={() => toggleCompare(item.id)}
                    />
                    Comparer
                  </label>
                  {run && (
                    <Button
                      aria-label={`Supprimer ${item.name}`}
                      size="icon"
                      variant="ghost"
                      onClick={() => remove.mutate(item.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {comparison.data && (
            <div className="mt-5 rounded-xl border bg-background/70 p-4">
              <p className="font-semibold">
                {comparison.data.changes.length} différence(s) détectée(s)
              </p>
              <div className="mt-3 space-y-2">
                {comparison.data.changes.map((change) => (
                  <div
                    key={change.key}
                    className="grid gap-2 text-sm sm:grid-cols-3"
                  >
                    <strong>{change.key}</strong>
                    <span className="break-words">
                      Avant : {change.before?.raw_value || "absent"}
                    </span>
                    <span className="break-words">
                      Après : {change.after?.raw_value || "absent"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
