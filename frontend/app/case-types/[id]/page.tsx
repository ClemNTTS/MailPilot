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
import { TemplateEditor } from "@/components/template-editor";
import {
  DecisionRules,
  type DecisionRulesValue,
} from "@/components/case-type/decision-rules";
import { FieldForm } from "@/components/case-type/field-form";
import {
  FieldPicker,
  fieldSuggestionsKey,
} from "@/components/case-types/field-picker";
import {
  type FieldSuggestion,
  fieldFromSuggestion,
  originLabel,
} from "@/components/case-types/field-suggestions";
import {
  readRules,
  ruleErrors,
} from "@/components/case-types/validation-rules";
import { validationLabel } from "@/lib/case-labels";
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
  valid_configuration: boolean;
  configuration_errors: string[];
  outcomes: Array<{ key: string; result: string; message?: string }>;
  would_publish: boolean;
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
  ["integer", "Nombre entier"],
  ["decimal", "Montant ou nombre"],
  ["boolean", "Oui / non"],
  ["date", "Date"],
  ["datetime", "Date et heure"],
  ["email", "E-mail"],
  ["phone", "Téléphone"],
  ["iban", "IBAN"],
  ["registration_number", "SIREN / SIRET"],
  ["address", "Adresse"],
  ["enum", "Liste"],
  ["document", "Document"],
  ["json", "Données structurées"],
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
  // Without this right the page only shows the configuration: nothing can be changed.
  const manage = useCan()("case_types.manage");
  const [fieldDialog, setFieldDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [draft, setDraft] = useState<FieldDraft>(emptyField);
  const [rulesText, setRulesText] = useState("{}");
  // Set when the form was opened from a template variable: where it comes from.
  const [reusedFrom, setReusedFrom] = useState<string>();
  const [formSeed, setFormSeed] = useState(0);
  const [testDialog, setTestDialog] = useState(false);
  const [testValues, setTestValues] = useState<Record<string, string>>({});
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
      queryClient.invalidateQueries({ queryKey: fieldSuggestionsKey(id) }),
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
  const removeType = useMutation({
    mutationFn: (family: boolean) =>
      apiJson(`/api/v1/case-types/${id}?family=${family}`, {
        method: "DELETE",
      }),
    onSuccess: () => window.location.assign("/case-types"),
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
      const reading = readRules(rulesText);
      if (!reading.rules) {
        throw new Error(
          `Les règles de contrôle (Réglages avancés) ne sont pas enregistrables. ${reading.error}`,
        );
      }
      const rules = reading.rules;
      const problems = ruleErrors(rules, [
        draft.key,
        ...(fields.data ?? []).map((item) => item.key),
      ]);
      if (problems.length) {
        throw new Error(
          `Les règles de contrôle (Réglages avancés) sont à corriger. ${problems.join(" ")}`,
        );
      }
      if (!draft.label.trim() || !/^[a-z][a-z0-9_]*$/.test(draft.key)) {
        throw new Error(
          draft.label.trim()
            ? "L’identifiant technique (Réglages avancés) doit commencer par une lettre et ne contenir que des minuscules, des chiffres et « _ »."
            : "Donnez un nom à l’information.",
        );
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
  // A field already defined in another type is copied as is, through the same creation
  // call as the form: it stays editable in the list like any other field of the draft.
  const addSuggestion = useMutation({
    mutationFn: async (suggestion: FieldSuggestion) => {
      const { field, droppedChecks } = fieldFromSuggestion(
        suggestion,
        (fields.data ?? []).map((item) => item.key),
      );
      await apiJson(`/api/v1/case-types/${id}/fields`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(field),
      });
      return { suggestion, droppedChecks };
    },
    onSuccess: async ({ suggestion, droppedChecks }) => {
      setMessage(
        `Champ « ${suggestion.label} » ajouté, repris de « ${suggestion.origins[0]?.name ?? "un autre type"} ». Vous pouvez le modifier dans la liste.${
          droppedChecks
            ? " Une comparaison avec une information absente de ce type de dossier n’a pas été reprise."
            : ""
        }`,
      );
      await refresh();
    },
  });
  const optimize = useMutation({
    mutationFn: () =>
      apiJson<{ proposal?: string; engine?: string }>(
        "/api/v1/fields/optimize-description",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            description: draft.description,
            label: draft.label,
            field_type: draft.field_type,
          }),
        },
      ),
    onSuccess: (result) =>
      setDraft((current) => ({
        ...current,
        ai_optimized_description: result.proposal || current.description,
      })),
  });
  const activeFields = (fields.data ?? []).filter(
    (field) => field.is_active ?? true,
  );
  const testConfiguration = useMutation({
    mutationFn: () =>
      apiJson<ConfigurationResult>(`/api/v1/case-types/${id}/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ values: testValues }),
      }),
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
  const draftVersion = current?.status === "draft";
  const editable = manage && draftVersion;

  function pickSuggestion(suggestion: FieldSuggestion): boolean {
    if (!suggestion.from_template_only) {
      addSuggestion.mutate(suggestion);
      return false;
    }
    // A template only gives a name: the form opens so the type and description are checked.
    const { field } = fieldFromSuggestion(
      suggestion,
      (fields.data ?? []).map((item) => item.key),
    );
    setEditingId(undefined);
    setDraft(field);
    setRulesText("{}");
    setReusedFrom(suggestion.origins.map(originLabel).join(" · "));
    setFormSeed((seed) => seed + 1);
    saveField.reset();
    optimize.reset();
    setFieldDialog(true);
    return true;
  }

  function openField(field?: Field) {
    setReusedFrom(undefined);
    setFormSeed((seed) => seed + 1);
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

  const mutationError =
    publish.error ||
    createVersion.error ||
    duplicate.error ||
    addSuggestion.error;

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
            : !manage
              ? "Vous consultez cette configuration : votre accès ne permet pas de la modifier."
              : "Cette version est immuable afin de préserver les dossiers qui l’utilisent."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={draftVersion ? "secondary" : "success"}>
              {draftVersion ? "Brouillon" : "Publié"}
            </Badge>
            {manage && (
              <>
                <Button
                  variant="outline"
                  aria-label="Supprimer ce type de dossier"
                  onClick={() => {
                    removeType.reset();
                    setDeleteDialog(true);
                  }}
                >
                  <Trash2 data-icon="inline-start" />
                  Supprimer
                </Button>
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
                    <Button
                      variant="outline"
                      onClick={() => setTestDialog(true)}
                    >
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
              </>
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
        fields={(fields.data ?? []).map((item) => ({
          key: item.key,
          label: item.label,
        }))}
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
            <div className="flex flex-wrap justify-end gap-2">
              <FieldPicker
                caseTypeId={id}
                onPick={pickSuggestion}
                busy={addSuggestion.isPending}
              />
              <Button onClick={() => openField()}>
                <Plus className="size-4" />
                Ajouter un champ
              </Button>
            </div>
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
              {editable
                ? "Ajoutez un premier champ pour décrire les informations attendues, ou reprenez un champ que vous avez déjà défini ailleurs."
                : manage
                  ? "Ajoutez un premier champ pour décrire les informations attendues."
                  : "Aucun champ n’est encore défini."}
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Supprimer « {current.name} » ?</DialogTitle>
            <DialogDescription>
              La suppression est définitive. Un type qui a déjà servi à des
              dossiers, ou qui est rattaché à une boîte e-mail, ne peut pas être
              supprimé.
            </DialogDescription>
          </DialogHeader>
          {removeType.error && (
            <Alert variant="destructive">
              <AlertDescription>{removeType.error.message}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            {editable && (versions.data?.length ?? 0) > 1 && (
              <Button
                variant="outline"
                disabled={removeType.isPending}
                onClick={() => removeType.mutate(false)}
              >
                Ce brouillon seulement
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={removeType.isPending}
              onClick={() => removeType.mutate(true)}
            >
              {(versions.data?.length ?? 0) > 1
                ? `Le type et ses ${versions.data?.length} versions`
                : "Supprimer définitivement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={fieldDialog} onOpenChange={setFieldDialog}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Modifier le champ" : "Ajouter un champ"}
            </DialogTitle>
            <DialogDescription>
              Dites à MailPilot ce qu’il doit retrouver dans les e-mails et
              leurs pièces jointes.
            </DialogDescription>
          </DialogHeader>
          {saveField.error && (
            <Alert variant="destructive">
              <AlertDescription>{saveField.error.message}</AlertDescription>
            </Alert>
          )}
          {reusedFrom && (
            <Alert>
              <AlertDescription>
                Repris de « {reusedFrom} ». Un template ne donne que le nom :
                vérifiez le libellé, le type et la description avant
                d’enregistrer.
              </AlertDescription>
            </Alert>
          )}
          <FieldForm
            key={`${editingId ?? "new"}-${formSeed}`}
            keyLocked={Boolean(reusedFrom)}
            otherFields={(fields.data ?? [])
              .filter((item) => item.id !== editingId)
              .map((item) => ({ key: item.key, label: item.label }))}
            draft={draft}
            setDraft={setDraft}
            rulesText={rulesText}
            setRulesText={setRulesText}
            editing={Boolean(editingId)}
            takenKeys={(fields.data ?? []).map((item) => item.key)}
            improving={optimize.isPending}
            onImprove={() => optimize.mutate()}
          />
          {optimize.error && (
            <Alert>
              <AlertDescription>{optimize.error.message}</AlertDescription>
            </Alert>
          )}
          {optimize.data?.engine && (
            <p className="text-xs text-muted-foreground">
              Reformulé par {optimize.data.engine}.
            </p>
          )}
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
        <DialogContent className="max-h-[90vh] sm:max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Tester la configuration</DialogTitle>
            <DialogDescription>
              Essayez votre configuration sur un vrai e-mail, ou tapez quelques
              valeurs pour voir comment elles seraient contrôlées. Aucun dossier
              n’est créé.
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
            {activeFields.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {activeFields.map((field) => (
                  <div key={field.key} className="flex flex-col gap-1.5">
                    <Label htmlFor={`test-${field.key}`}>
                      {field.label}
                      {field.required && (
                        <span className="text-muted-foreground">
                          {" "}
                          · indispensable
                        </span>
                      )}
                    </Label>
                    <Input
                      id={`test-${field.key}`}
                      aria-label={`Valeur de test : ${field.label}`}
                      placeholder="Laissez vide pour simuler une information absente"
                      value={testValues[field.key] ?? ""}
                      onChange={(event) =>
                        setTestValues({
                          ...testValues,
                          [field.key]: event.target.value,
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Ajoutez d’abord un champ à ce type de dossier.
              </p>
            )}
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
                {!testConfiguration.data.valid_configuration
                  ? "Configuration à corriger"
                  : testConfiguration.data.would_publish
                    ? "Tout est conforme"
                    : "Un dossier avec ces valeurs serait arrêté"}
              </AlertTitle>
              <AlertDescription>
                <ul className="mt-2 flex flex-col gap-2">
                  {testConfiguration.data.configuration_errors.map(
                    (item, index) => (
                      <li key={`error-${index}`} className="text-destructive">
                        {item}
                      </li>
                    ),
                  )}
                  {testConfiguration.data.outcomes.map((item, index) => (
                    <li
                      key={`${item.key}-${index}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Badge variant={validationLabel(item.result).tone}>
                        {validationLabel(item.result).label}
                      </Badge>
                      <span className="font-medium">
                        {item.key
                          .split(":")
                          .map(
                            (key) =>
                              fields.data?.find((field) => field.key === key)
                                ?.label ?? key,
                          )
                          .join(" et ")}
                      </span>
                      <span className="text-muted-foreground">
                        {item.message}
                      </span>
                    </li>
                  ))}
                </ul>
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
                  {validationLabel(value.result).label} · lecture{" "}
                  {Math.round(value.confidence * 100)} %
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
  fields,
  onSaved,
}: {
  current: CaseType;
  editable: boolean;
  fields: Array<{ key: string; label: string }>;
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
  const [decisionRules, setDecisionRules] = useState<DecisionRulesValue>(
    current.decision_rules || {},
  );
  const save = useMutation({
    mutationFn: () =>
      apiJson(`/api/v1/case-types/${current.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          description,
          response_templates: responseTemplates,
          decision_rules: decisionRules,
        }),
      }),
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
            Les messages que MailPilot envoie tout seul au correspondant. Les
            blocs de couleur sont remplacés par les vraies valeurs du dossier au
            moment de l’envoi.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          {Object.entries(responseTemplates).map(([kind, template]) => (
            <div
              key={kind}
              className="space-y-3 rounded-xl border bg-muted/20 p-4"
            >
              <h3 className="font-medium">{labels[kind] || kind}</h3>
              <TemplateEditor
                id={`reply-${kind}`}
                name={labels[kind] || kind}
                subject={template.subject}
                body={template.body}
                disabled={!editable}
                onChange={(key, value) => updateTemplate(kind, key, value)}
              />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Règles de décision</CardTitle>
          <CardDescription>
            Ce que MailPilot décide tout seul une fois les informations
            relevées. S’applique aux prochains dossiers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DecisionRules
            value={decisionRules}
            onChange={setDecisionRules}
            disabled={!editable}
            fields={fields}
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
