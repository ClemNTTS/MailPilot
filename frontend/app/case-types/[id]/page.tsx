"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Beaker,
  Check,
  Copy,
  FileUp,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";

import { apiJson, apiList } from "../../api";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type CaseType = {
  id: string;
  family_id: string;
  name: string;
  description: string;
  version: number;
  status: "draft" | "published";
  is_active: boolean;
  published_at?: string;
  response_templates: Record<string, ResponseTemplate>;
  decision_rules: Record<string, unknown>;
};
type ResponseTemplate = { subject: string; body: string };
type Field = {
  id: string;
  key: string;
  label: string;
  description: string;
  ai_optimized_description?: string;
  field_type: string;
  required: boolean;
  validation_rules: Record<string, unknown>;
  accepted_sources: string[];
  allowed_document_types: string[];
  is_active: boolean;
  order_index: number;
};
type FieldDraft = Omit<Field, "id">;
type ConfigurationResult = {
  valid?: boolean;
  errors?: Array<string | { message?: string }>;
  results?: Array<{ key: string; result: string; explanation?: string }>;
};
type EmailPreview = {
  email: { subject: string; sender: string; body_excerpt: string };
  attachments: Array<{
    filename: string;
    detected_mime: string;
    size: number;
    status: string;
    security_reason?: string;
    characters: number;
    page_count?: number;
  }>;
  values: Array<{
    key: string;
    label: string;
    found: boolean;
    raw_value?: string;
    confidence: number;
    result: string;
    explanation?: string;
    source?: { type: string; filename?: string; excerpt?: string };
  }>;
  missing_fields: string[];
  prompt_injection_detected: boolean;
  metrics: { provider?: string; model?: string; tokens?: number };
};

const emptyField: FieldDraft = {
  key: "",
  label: "",
  description: "",
  ai_optimized_description: "",
  field_type: "text",
  required: false,
  validation_rules: {},
  accepted_sources: ["email_body", "attachment"],
  allowed_document_types: [],
  is_active: true,
  order_index: 0,
};
const fieldTypes = [
  ["text", "Texte"],
  ["long_text", "Texte long"],
  ["integer", "Entier"],
  ["decimal", "Décimal"],
  ["boolean", "Booléen"],
  ["date", "Date"],
  ["datetime", "Date et heure"],
  ["email", "E-mail"],
  ["phone", "Téléphone"],
  ["iban", "IBAN"],
  ["registration_number", "Immatriculation"],
  ["address", "Adresse"],
  ["enum", "Liste"],
  ["document", "Document"],
  ["json", "JSON"],
];
const defaultResponseTemplates: Record<string, ResponseTemplate> = {
  acknowledgement: {
    subject: "[{{reference}}] Accusé de réception",
    body: "Bonjour,\n\nNous avons bien reçu votre demande sous la référence {{reference}}.\n\nCordialement,",
  },
  incomplete: {
    subject: "[{{reference}}] Informations complémentaires requises",
    body: "Bonjour,\n\nMerci de nous transmettre : {{missing_fields}}.{{comment}}\n\nRépondez directement à ce message.\n\nCordialement,",
  },
  complete: {
    subject: "[{{reference}}] Dossier complet",
    body: "Bonjour,\n\nVotre dossier {{reference}} est complet et passe à l’étape d’analyse.\n\nCordialement,",
  },
  warning: {
    subject: "[{{reference}}] Vérification complémentaire requise",
    body: "Bonjour,\n\nUne vérification complémentaire est nécessaire : {{missing_fields}}.{{comment}}\n\nCordialement,",
  },
};

export default function CaseTypeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const queryClient = useQueryClient();
  const [fieldDialog, setFieldDialog] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [draft, setDraft] = useState<FieldDraft>(emptyField);
  const [rulesText, setRulesText] = useState("{}");
  const [testDialog, setTestDialog] = useState(false);
  const [testValues, setTestValues] = useState("{}");
  const [testEmailFile, setTestEmailFile] = useState<File>();
  const [message, setMessage] = useState<string>();

  const caseType = useQuery({
    queryKey: ["case-type", id],
    queryFn: () => apiJson<CaseType>(`/api/v1/case-types/${id}`),
  });
  const fields = useQuery({
    queryKey: ["case-type-fields", id],
    queryFn: () => apiList<Field>(`/api/v1/case-types/${id}/fields`),
  });
  const versions = useQuery({
    queryKey: ["case-type-versions", id],
    queryFn: () => apiList<CaseType>(`/api/v1/case-types/${id}/versions`),
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["case-type", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-type-fields", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-type-versions", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-types"] }),
    ]);
  };

  const publish = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/publish`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(
        "Version publiée. Les dossiers existants conservent leur version.",
      );
      await refresh();
    },
  });
  const createVersion = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/versions`, {
        method: "POST",
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  const duplicate = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/duplicate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  const saveField = useMutation({
    mutationFn: async () => {
      const rules = JSON.parse(rulesText) as unknown;
      if (!rules || Array.isArray(rules) || typeof rules !== "object") {
        throw new Error("Les règles doivent être un objet JSON.");
      }
      if (!draft.label.trim() || !/^[a-z][a-z0-9_]*$/.test(draft.key)) {
        throw new Error("Renseignez un libellé et une clé technique valide.");
      }
      return apiJson(
        editingId
          ? `/api/v1/fields/${editingId}`
          : `/api/v1/case-types/${id}/fields`,
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...draft, validation_rules: rules }),
        },
      );
    },
    onSuccess: async () => {
      setFieldDialog(false);
      setMessage(editingId ? "Champ modifié." : "Champ ajouté.");
      await refresh();
    },
  });
  const optimize = useMutation({
    mutationFn: () =>
      apiJson<{ proposal?: string }>("/api/v1/fields/optimize-description", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          description: draft.description,
          label: draft.label,
          field_type: draft.field_type,
        }),
      }),
    onSuccess: (result) =>
      setDraft((current) => ({
        ...current,
        ai_optimized_description: result.proposal || current.description,
      })),
  });
  const testConfiguration = useMutation({
    mutationFn: () => {
      const values = JSON.parse(testValues) as unknown;
      if (!values || Array.isArray(values) || typeof values !== "object")
        throw new Error("Les valeurs doivent former un objet JSON.");
      return apiJson<ConfigurationResult>(`/api/v1/case-types/${id}/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ values }),
      });
    },
  });
  const testEmail = useMutation({
    mutationFn: () => {
      if (!testEmailFile) throw new Error("Sélectionnez un fichier EML.");
      const form = new FormData();
      form.append("file", testEmailFile);
      return apiJson<EmailPreview>(`/api/v1/case-types/${id}/test-email`, {
        method: "POST",
        body: form,
      });
    },
  });

  const current = caseType.data;
  const editable = current?.status === "draft";

  function openField(field?: Field) {
    setEditingId(field?.id);
    setDraft(
      field
        ? {
            key: field.key,
            label: field.label,
            description: field.description,
            ai_optimized_description: field.ai_optimized_description || "",
            field_type: field.field_type,
            required: field.required,
            validation_rules: field.validation_rules || {},
            accepted_sources: field.accepted_sources || [],
            allowed_document_types: field.allowed_document_types || [],
            is_active: field.is_active ?? true,
            order_index: field.order_index,
          }
        : { ...emptyField, order_index: fields.data?.length || 0 },
    );
    setRulesText(JSON.stringify(field?.validation_rules || {}, null, 2));
    saveField.reset();
    optimize.reset();
    setFieldDialog(true);
  }

  async function remove(field: Field) {
    if (!confirm(`Supprimer le champ « ${field.label} » ?`)) return;
    await apiJson(`/api/v1/fields/${field.id}`, { method: "DELETE" });
    setMessage("Champ supprimé.");
    await refresh();
  }

  async function move(index: number, direction: -1 | 1) {
    const all = fields.data || [];
    const target = index + direction;
    if (target < 0 || target >= all.length) return;
    const first = all[index];
    const second = all[target];
    await Promise.all([
      apiJson(`/api/v1/fields/${first.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...first,
          id: undefined,
          order_index: second.order_index,
        }),
      }),
      apiJson(`/api/v1/fields/${second.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...second,
          id: undefined,
          order_index: first.order_index,
        }),
      }),
    ]);
    await refresh();
  }

  if (caseType.isPending) return <Skeleton className="h-[32rem] rounded-2xl" />;
  if (!current || caseType.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {caseType.error?.message || "Type de dossier introuvable."}
        </AlertDescription>
      </Alert>
    );
  }

  const mutationError = publish.error || createVersion.error || duplicate.error;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/case-types">
          <ArrowLeft className="size-4" />
          Retour aux types
        </Link>
      </Button>
      <PageHeader
        eyebrow={`Configuration métier · version ${current.version}`}
        title={current.name}
        description={
          editable
            ? "Cette version est un brouillon : configurez-la, testez-la puis publiez-la."
            : "Cette version est immuable afin de préserver les dossiers qui l’utilisent."
        }
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={editable ? "secondary" : "success"}>
              {editable ? "Brouillon" : "Publié"}
            </Badge>
            <Button
              variant="outline"
              disabled={duplicate.isPending}
              onClick={() => duplicate.mutate()}
            >
              <Copy className="size-4" />
              Dupliquer
            </Button>
            {editable ? (
              <>
                <Button variant="outline" onClick={() => setTestDialog(true)}>
                  <Beaker className="size-4" />
                  Tester
                </Button>
                <Button
                  disabled={publish.isPending}
                  onClick={() => publish.mutate()}
                >
                  <Check className="size-4" />
                  Publier
                </Button>
              </>
            ) : (
              <Button
                disabled={createVersion.isPending}
                onClick={() => createVersion.mutate()}
              >
                <Copy className="size-4" />
                Créer une nouvelle version
              </Button>
            )}
          </div>
        }
      />

      {(message || mutationError) && (
        <Alert variant={mutationError ? "destructive" : "default"}>
          <AlertDescription>
            {mutationError?.message || message}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Historique des versions</CardTitle>
          <CardDescription>
            Chaque dossier reste lié à la configuration qui a servi à son
            traitement.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {versions.data?.map((version) => (
            <Button
              key={version.id}
              asChild
              variant={version.id === id ? "default" : "outline"}
              size="sm"
            >
              <Link href={`/case-types/${version.id}`}>
                v{version.version} ·{" "}
                {version.status === "published" ? "publiée" : "brouillon"}
              </Link>
            </Button>
          ))}
        </CardContent>
      </Card>

      <GeneralInformation
        current={current}
        editable={editable}
        onSaved={refresh}
      />

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Champs attendus</CardTitle>
            <CardDescription>
              L’ordre guide l’extraction et la présentation des preuves.
            </CardDescription>
          </div>
          {editable && (
            <Button onClick={() => openField()}>
              <Plus className="size-4" />
              Ajouter un champ
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {fields.isPending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : fields.data?.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-24">Ordre</TableHead>
                    <TableHead>Champ</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Contrôles</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fields.data.map((field, index) => (
                    <TableRow key={field.id}>
                      <TableCell>
                        {editable && (
                          <div className="flex gap-1">
                            <Button
                              aria-label={`Monter ${field.label}`}
                              variant="ghost"
                              size="sm"
                              disabled={index === 0}
                              onClick={() => void move(index, -1)}
                            >
                              <ArrowUp />
                            </Button>
                            <Button
                              aria-label={`Descendre ${field.label}`}
                              variant="ghost"
                              size="sm"
                              disabled={index === fields.data.length - 1}
                              onClick={() => void move(index, 1)}
                            >
                              <ArrowDown />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <p className="font-medium">{field.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {field.key}
                        </p>
                      </TableCell>
                      <TableCell>
                        {fieldTypes.find(
                          ([value]) => value === field.field_type,
                        )?.[1] || field.field_type}
                      </TableCell>
                      <TableCell className="space-x-1">
                        {field.required && (
                          <Badge variant="warning">Obligatoire</Badge>
                        )}
                        {!field.is_active && (
                          <Badge variant="secondary">Inactif</Badge>
                        )}
                        {Object.keys(field.validation_rules || {}).length >
                          0 && <Badge variant="outline">Règles</Badge>}
                      </TableCell>
                      <TableCell>
                        {editable ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              aria-label={`Modifier ${field.label}`}
                              variant="ghost"
                              size="sm"
                              onClick={() => openField(field)}
                            >
                              <Pencil />
                            </Button>
                            <Button
                              aria-label={`Supprimer ${field.label}`}
                              variant="ghost"
                              size="sm"
                              className="text-destructive"
                              onClick={() => void remove(field)}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        ) : (
                          <p className="text-right text-xs text-muted-foreground">
                            Lecture seule
                          </p>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Ajoutez un premier champ pour décrire les informations attendues.
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={fieldDialog} onOpenChange={setFieldDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Modifier le champ" : "Ajouter un champ"}
            </DialogTitle>
            <DialogDescription>
              La clé technique sera utilisée dans l’API et dans les templates
              Office.
            </DialogDescription>
          </DialogHeader>
          {saveField.error && (
            <Alert variant="destructive">
              <AlertDescription>{saveField.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Libellé">
              <Input
                aria-label="Libellé"
                value={draft.label}
                onChange={(event) =>
                  setDraft({ ...draft, label: event.target.value })
                }
              />
            </FormField>
            <FormField label="Clé technique">
              <Input
                aria-label="Clé technique"
                value={draft.key}
                placeholder="company_name"
                onChange={(event) =>
                  setDraft({ ...draft, key: event.target.value })
                }
              />
            </FormField>
            <div className="space-y-2 sm:col-span-2">
              <Label>Description métier</Label>
              <Textarea
                aria-label="Description métier"
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!draft.description.trim() || optimize.isPending}
                onClick={() => optimize.mutate()}
              >
                <Sparkles className="size-4" />
                {optimize.isPending ? "Optimisation…" : "Proposer avec Mistral"}
              </Button>
            </div>
            {draft.ai_optimized_description && (
              <div className="space-y-2 rounded-xl border bg-primary/5 p-4 sm:col-span-2">
                <Label>
                  Description optimisée — modifiable avant enregistrement
                </Label>
                <Textarea
                  value={draft.ai_optimized_description}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      ai_optimized_description: event.target.value,
                    })
                  }
                />
              </div>
            )}
            <FormField label="Type">
              <NativeSelect
                aria-label="Type de champ"
                value={draft.field_type}
                onChange={(event) =>
                  setDraft({ ...draft, field_type: event.target.value })
                }
              >
                {fieldTypes.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Sources acceptées">
              <Input
                aria-label="Sources acceptées"
                value={draft.accepted_sources.join(", ")}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    accepted_sources: event.target.value
                      .split(",")
                      .map((value) => value.trim())
                      .filter(Boolean),
                  })
                }
              />
            </FormField>
            <FormField label="Types de documents autorisés">
              <Input
                aria-label="Types de documents autorisés"
                placeholder="bank_details, registration_proof"
                value={draft.allowed_document_types.join(", ")}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    allowed_document_types: event.target.value
                      .split(",")
                      .map((value) => value.trim())
                      .filter(Boolean),
                  })
                }
              />
            </FormField>
            <div className="space-y-2 sm:col-span-2">
              <Label>Règles JSON</Label>
              <Textarea
                aria-label="Règles JSON"
                className="min-h-36 font-mono text-xs"
                value={rulesText}
                spellCheck={false}
                onChange={(event) => setRulesText(event.target.value)}
              />
            </div>
            <label className="flex items-center gap-3 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={draft.required}
                onChange={(event) =>
                  setDraft({ ...draft, required: event.target.checked })
                }
              />
              Ce champ est obligatoire
            </label>
            <label className="flex items-center gap-3 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={draft.is_active}
                onChange={(event) =>
                  setDraft({ ...draft, is_active: event.target.checked })
                }
              />
              Champ actif dans cette version
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={saveField.isPending}
              onClick={() => saveField.mutate()}
            >
              <Save className="size-4" />
              {saveField.isPending ? "Enregistrement…" : "Enregistrer le champ"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={testDialog} onOpenChange={setTestDialog}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Tester la configuration</DialogTitle>
            <DialogDescription>
              Analysez un véritable e-mail avec ses pièces jointes ou vérifiez
              rapidement des valeurs JSON. Aucun dossier ne sera créé.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
            <div>
              <h3 className="font-medium">Test avec un e-mail réel</h3>
              <p className="text-sm text-muted-foreground">
                Le corps, les pièces jointes, leur sécurité et les sources
                d’extraction seront analysés.
              </p>
            </div>
            <Input
              aria-label="E-mail EML de test"
              type="file"
              accept=".eml,message/rfc822"
              onChange={(event) => setTestEmailFile(event.target.files?.[0])}
            />
            <Button
              variant="outline"
              disabled={!testEmailFile || testEmail.isPending}
              onClick={() => testEmail.mutate()}
            >
              <FileUp className="size-4" />
              {testEmail.isPending ? "Analyse…" : "Analyser l’e-mail"}
            </Button>
            {testEmail.error && (
              <Alert variant="destructive">
                <AlertDescription>{testEmail.error.message}</AlertDescription>
              </Alert>
            )}
            {testEmail.data && <EmailPreviewResult preview={testEmail.data} />}
          </div>
          <div className="space-y-4 rounded-xl border p-4">
            <div>
              <h3 className="font-medium">Test rapide avec des valeurs</h3>
              <p className="text-sm text-muted-foreground">
                Contrôlez les formats et les cohérences sans lancer l’extraction
                documentaire.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Valeurs JSON</Label>
              <Textarea
                aria-label="Valeurs JSON"
                className="min-h-40 font-mono text-xs"
                value={testValues}
                spellCheck={false}
                onChange={(event) => setTestValues(event.target.value)}
              />
            </div>
          </div>
          {testConfiguration.error && (
            <Alert variant="destructive">
              <AlertDescription>
                {testConfiguration.error.message}
              </AlertDescription>
            </Alert>
          )}
          {testConfiguration.data && (
            <Alert>
              <AlertTitle>
                {testConfiguration.data.valid === false
                  ? "Configuration à corriger"
                  : "Test terminé"}
              </AlertTitle>
              <AlertDescription>
                <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">
                  {JSON.stringify(testConfiguration.data, null, 2)}
                </pre>
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              disabled={testConfiguration.isPending}
              onClick={() => testConfiguration.mutate()}
            >
              <Beaker className="size-4" />
              {testConfiguration.isPending ? "Test…" : "Exécuter le test"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmailPreviewResult({ preview }: { preview: EmailPreview }) {
  return (
    <div className="space-y-4">
      {preview.prompt_injection_detected && (
        <Alert variant="destructive">
          <AlertTitle>Instruction malveillante détectée</AlertTitle>
          <AlertDescription>
            Le contenu a été traité comme une donnée et jamais comme une
            instruction.
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">Objet</p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.subject || "Sans objet"}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">Expéditeur</p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.sender || "Inconnu"}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">Extraction</p>
          <p className="mt-1 text-sm font-medium">
            {preview.metrics.provider || "désactivée"} ·{" "}
            {preview.metrics.tokens || 0} tokens
          </p>
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">Valeurs proposées</h4>
        <div className="space-y-2">
          {preview.values.map((value) => (
            <div
              key={value.key}
              className="flex flex-col gap-2 rounded-lg border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm font-medium">{value.label}</p>
                <p className="text-xs text-muted-foreground">
                  {value.source?.filename ||
                    value.source?.type ||
                    "Aucune source"}
                  {value.source?.excerpt
                    ? ` · « ${value.source.excerpt} »`
                    : ""}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-sm">
                  {value.found
                    ? String(value.raw_value || "Valeur structurée")
                    : "Non trouvé"}
                </p>
                <Badge
                  variant={
                    value.result === "pass"
                      ? "success"
                      : value.result === "human_review"
                        ? "warning"
                        : "secondary"
                  }
                >
                  {value.result} · {Math.round(value.confidence * 100)}%
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">Pièces jointes</h4>
        <div className="flex flex-wrap gap-2">
          {preview.attachments.map((attachment) => (
            <Badge
              key={attachment.filename}
              variant={
                attachment.status === "accepted" ? "success" : "destructive"
              }
            >
              {attachment.filename} · {attachment.status}
              {attachment.security_reason
                ? ` (${attachment.security_reason})`
                : ""}
            </Badge>
          ))}
          {!preview.attachments.length && (
            <span className="text-sm text-muted-foreground">
              Aucune pièce jointe.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneralInformation({
  current,
  editable,
  onSaved,
}: {
  current: CaseType;
  editable: boolean;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(current.name);
  const [description, setDescription] = useState(current.description);
  const [responseTemplates, setResponseTemplates] = useState<
    Record<string, ResponseTemplate>
  >({
    ...defaultResponseTemplates,
    ...(current.response_templates || {}),
  });
  const [decisionRules, setDecisionRules] = useState(
    JSON.stringify(current.decision_rules || {}, null, 2),
  );
  const save = useMutation({
    mutationFn: () => {
      const parsedRules = JSON.parse(decisionRules) as unknown;
      if (
        !parsedRules ||
        Array.isArray(parsedRules) ||
        typeof parsedRules !== "object"
      ) {
        throw new Error("Les règles de décision doivent former un objet JSON.");
      }
      return apiJson(`/api/v1/case-types/${current.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          description,
          response_templates: responseTemplates,
          decision_rules: parsedRules,
        }),
      });
    },
    onSuccess: onSaved,
  });
  const updateTemplate = (
    kind: string,
    key: keyof ResponseTemplate,
    value: string,
  ) => {
    setResponseTemplates((templates) => ({
      ...templates,
      [kind]: { ...templates[kind], [key]: value },
    }));
  };
  const labels: Record<string, string> = {
    acknowledgement: "Accusé de réception",
    incomplete: "Dossier incomplet",
    complete: "Dossier complet",
    warning: "Avertissement",
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Informations générales</CardTitle>
          <CardDescription>
            Expliquez clairement le processus afin de guider les opérateurs et
            l’extraction.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormField label="Nom">
            <Input
              aria-label="Nom du type"
              disabled={!editable}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>
          <FormField label="Description">
            <Textarea
              aria-label="Description du type"
              disabled={!editable}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Réponses automatiques</CardTitle>
          <CardDescription>
            Ces messages sont versionnés avec le type de dossier. Variables
            autorisées : <code>{"{{reference}}"}</code>,{" "}
            <code>{"{{missing_fields}}"}</code>, <code>{"{{comment}}"}</code>,{" "}
            <code>{"{{sender_email}}"}</code> et <code>{"{{case_title}}"}</code>
            .
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          {Object.entries(responseTemplates).map(([kind, template]) => (
            <div
              key={kind}
              className="space-y-3 rounded-xl border bg-muted/20 p-4"
            >
              <h3 className="font-medium">{labels[kind] || kind}</h3>
              <FormField label="Objet">
                <Input
                  aria-label={`Objet ${labels[kind] || kind}`}
                  disabled={!editable}
                  value={template.subject}
                  onChange={(event) =>
                    updateTemplate(kind, "subject", event.target.value)
                  }
                />
              </FormField>
              <FormField label="Corps">
                <Textarea
                  aria-label={`Corps ${labels[kind] || kind}`}
                  className="min-h-36"
                  disabled={!editable}
                  value={template.body}
                  onChange={(event) =>
                    updateTemplate(kind, "body", event.target.value)
                  }
                />
              </FormField>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Règles de décision</CardTitle>
          <CardDescription>
            Configuration JSON versionnée utilisée par les prochaines exécutions
            du pipeline.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            aria-label="Règles de décision JSON"
            className="min-h-40 font-mono text-xs"
            disabled={!editable}
            value={decisionRules}
            onChange={(event) => setDecisionRules(event.target.value)}
          />
        </CardContent>
      </Card>
      {save.error && (
        <Alert variant="destructive">
          <AlertDescription>{save.error.message}</AlertDescription>
        </Alert>
      )}
      {editable && (
        <Button
          disabled={
            save.isPending ||
            name.trim().length < 3 ||
            description.trim().length < 10
          }
          onClick={() => save.mutate()}
        >
          <Save className="size-4" />
          Enregistrer toute la configuration
        </Button>
      )}
    </div>
  );
}

function FormField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
