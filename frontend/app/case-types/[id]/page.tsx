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

import { useFormatter, useTranslations } from "use-intl";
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
import type { T } from "@/lib/i18n";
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
// The types that have a text in `messages/*/caseTypes.json`; another one is shown as it came.
const fieldTypes = [
  "text",
  "long_text",
  "integer",
  "decimal",
  "boolean",
  "date",
  "datetime",
  "email",
  "phone",
  "iban",
  "registration_number",
  "address",
  "enum",
  "document",
  "json",
] as const;
function fieldTypeLabel(t: T, type: string): string {
  const known = fieldTypes.find((item) => item === type);
  return known ? t(`caseTypes.fieldType.${known}`) : type;
}
const replyKinds = [
  "acknowledgement",
  "incomplete",
  "complete",
  "warning",
] as const;
function replyLabel(t: T, kind: string): string {
  const known = replyKinds.find((item) => item === kind);
  return known ? t(`caseTypes.replies.kind.${known}`) : kind;
}
/** The replies a type starts with, written in the language of whoever configures it. */
function defaultResponseTemplates(t: T): Record<string, ResponseTemplate> {
  return Object.fromEntries(
    replyKinds.map((kind) => [
      kind,
      {
        subject: t(`caseTypes.replies.defaults.${kind}Subject`),
        body: t(`caseTypes.replies.defaults.${kind}Body`),
      },
    ]),
  );
}

export default function CaseTypeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations();
  const format = useFormatter();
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
      setMessage(t("caseTypes.detail.published"));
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
      const reading = readRules(t, rulesText);
      if (!reading.rules) {
        throw new Error(
          t("caseTypes.fieldDialog.rulesUnreadable", { error: reading.error }),
        );
      }
      const rules = reading.rules;
      const problems = ruleErrors(t, rules, [
        draft.key,
        ...(fields.data ?? []).map((item) => item.key),
      ]);
      if (problems.length) {
        throw new Error(
          t("caseTypes.fieldDialog.rulesInvalid", {
            problems: problems.join(" "),
          }),
        );
      }
      if (!draft.label.trim() || !/^[a-z][a-z0-9_]*$/.test(draft.key)) {
        throw new Error(
          draft.label.trim()
            ? t("caseTypes.fieldDialog.keyInvalid")
            : t("caseTypes.fieldDialog.labelMissing"),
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
      setMessage(
        editingId ? t("caseTypes.fields.edited") : t("caseTypes.fields.added"),
      );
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
      const origin = suggestion.origins[0]?.name;
      const dropped = droppedChecks ? "yes" : "no";
      setMessage(
        origin === undefined
          ? t("caseTypes.fields.reusedUnknown", {
              label: suggestion.label,
              dropped,
            })
          : t("caseTypes.fields.reused", {
              label: suggestion.label,
              origin,
              dropped,
            }),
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
      if (!testEmailFile) throw new Error(t("caseTypes.test.emailFileMissing"));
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
    setReusedFrom(
      suggestion.origins.map((origin) => originLabel(t, origin)).join(" · "),
    );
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
    if (!confirm(t("caseTypes.fields.confirmDelete", { label: field.label })))
      return;
    await apiJson(`/api/v1/fields/${field.id}`, { method: "DELETE" });
    setMessage(t("caseTypes.fields.deleted"));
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
          {caseType.error?.message || t("caseTypes.detail.notFound")}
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
          {t("caseTypes.detail.back")}
        </Link>
      </Button>
      <PageHeader
        eyebrow={t("caseTypes.detail.eyebrow", { version: current.version })}
        title={current.name}
        description={
          editable
            ? t("caseTypes.detail.descriptionDraft")
            : !manage
              ? t("caseTypes.detail.descriptionReadOnly")
              : t("caseTypes.detail.descriptionPublished")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={draftVersion ? "secondary" : "success"}>
              {draftVersion
                ? t("caseTypes.status.draft")
                : t("caseTypes.status.published")}
            </Badge>
            {manage && (
              <>
                <Button
                  variant="outline"
                  aria-label={t("caseTypes.detail.deleteLabel")}
                  onClick={() => {
                    removeType.reset();
                    setDeleteDialog(true);
                  }}
                >
                  <Trash2 data-icon="inline-start" />
                  {t("common.delete")}
                </Button>
                <Button
                  variant="outline"
                  disabled={duplicate.isPending}
                  onClick={() => duplicate.mutate()}
                >
                  <Copy className="size-4" />
                  {t("common.duplicate")}
                </Button>
                {editable ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => setTestDialog(true)}
                    >
                      <Beaker className="size-4" />
                      {t("common.test")}
                    </Button>
                    <Button
                      disabled={publish.isPending}
                      onClick={() => publish.mutate()}
                    >
                      <Check className="size-4" />
                      {t("common.publish")}
                    </Button>
                  </>
                ) : (
                  <Button
                    disabled={createVersion.isPending}
                    onClick={() => createVersion.mutate()}
                  >
                    <Copy className="size-4" />
                    {t("caseTypes.detail.newVersion")}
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
          <CardTitle>{t("caseTypes.versions.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.versions.description")}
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
                {version.status === "published"
                  ? t("caseTypes.versions.published", {
                      version: version.version,
                    })
                  : t("caseTypes.versions.draft", { version: version.version })}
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
            <CardTitle>{t("caseTypes.fields.title")}</CardTitle>
            <CardDescription>
              {t("caseTypes.fields.description")}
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
                {t("caseTypes.fields.add")}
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
                    <TableHead className="w-24">
                      {t("caseTypes.fields.order")}
                    </TableHead>
                    <TableHead>{t("caseTypes.fields.field")}</TableHead>
                    <TableHead>{t("caseTypes.fields.type")}</TableHead>
                    <TableHead>{t("caseTypes.fields.checks")}</TableHead>
                    <TableHead className="text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fields.data.map((field, index) => (
                    <TableRow key={field.id}>
                      <TableCell>
                        {editable && (
                          <div className="flex gap-1">
                            <Button
                              aria-label={t("caseTypes.fields.moveUp", {
                                label: field.label,
                              })}
                              variant="ghost"
                              size="sm"
                              disabled={index === 0}
                              onClick={() => void move(index, -1)}
                            >
                              <ArrowUp />
                            </Button>
                            <Button
                              aria-label={t("caseTypes.fields.moveDown", {
                                label: field.label,
                              })}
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
                        {fieldTypeLabel(t, field.field_type)}
                      </TableCell>
                      <TableCell className="space-x-1">
                        {field.required && (
                          <Badge variant="warning">
                            {t("common.required")}
                          </Badge>
                        )}
                        {!field.is_active && (
                          <Badge variant="secondary">
                            {t("common.inactive")}
                          </Badge>
                        )}
                        {Object.keys(field.validation_rules || {}).length >
                          0 && (
                          <Badge variant="outline">
                            {t("caseTypes.fields.rules")}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {editable ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              aria-label={t("caseTypes.fields.edit", {
                                label: field.label,
                              })}
                              variant="ghost"
                              size="sm"
                              onClick={() => openField(field)}
                            >
                              <Pencil />
                            </Button>
                            <Button
                              aria-label={t("caseTypes.fields.delete", {
                                label: field.label,
                              })}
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
                            {t("caseTypes.fields.readOnly")}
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
                ? t("caseTypes.fields.emptyEditable")
                : manage
                  ? t("caseTypes.fields.emptyPublished")
                  : t("caseTypes.fields.emptyReadOnly")}
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("caseTypes.deleteDialog.title", { name: current.name })}
            </DialogTitle>
            <DialogDescription>
              {t("caseTypes.deleteDialog.description")}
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
                {t("caseTypes.deleteDialog.draftOnly")}
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={removeType.isPending}
              onClick={() => removeType.mutate(true)}
            >
              {(versions.data?.length ?? 0) > 1
                ? t("caseTypes.deleteDialog.allVersions", {
                    count: versions.data?.length ?? 0,
                  })
                : t("caseTypes.deleteDialog.permanent")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={fieldDialog} onOpenChange={setFieldDialog}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingId
                ? t("caseTypes.fieldDialog.editTitle")
                : t("caseTypes.fields.add")}
            </DialogTitle>
            <DialogDescription>
              {t("caseTypes.fieldDialog.description")}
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
                {t("caseTypes.fieldDialog.reusedFrom", { origin: reusedFrom })}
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
              {t("caseTypes.fieldDialog.rephrasedBy", {
                engine: optimize.data.engine,
              })}
            </p>
          )}
          <DialogFooter>
            <Button
              disabled={saveField.isPending}
              onClick={() => saveField.mutate()}
            >
              <Save className="size-4" />
              {saveField.isPending
                ? t("caseTypes.fieldDialog.saving")
                : t("caseTypes.fieldDialog.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={testDialog} onOpenChange={setTestDialog}>
        <DialogContent className="max-h-[90vh] sm:max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("caseTypes.test.title")}</DialogTitle>
            <DialogDescription>
              {t("caseTypes.test.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
            <div>
              <h3 className="font-medium">{t("caseTypes.test.emailTitle")}</h3>
              <p className="text-sm text-muted-foreground">
                {t("caseTypes.test.emailDescription")}
              </p>
            </div>
            <Input
              aria-label={t("caseTypes.test.emailFile")}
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
              {testEmail.isPending
                ? t("caseTypes.test.analysing")
                : t("caseTypes.test.analyse")}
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
              <h3 className="font-medium">{t("caseTypes.test.valuesTitle")}</h3>
              <p className="text-sm text-muted-foreground">
                {t("caseTypes.test.valuesDescription")}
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
                          {t("caseTypes.test.required")}
                        </span>
                      )}
                    </Label>
                    <Input
                      id={`test-${field.key}`}
                      aria-label={t("caseTypes.test.valueLabel", {
                        label: field.label,
                      })}
                      placeholder={t("caseTypes.test.valuePlaceholder")}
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
                {t("caseTypes.test.noFields")}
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
                  ? t("caseTypes.test.toFix")
                  : testConfiguration.data.would_publish
                    ? t("caseTypes.test.allPass")
                    : t("caseTypes.test.wouldStop")}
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
                      <Badge variant={validationLabel(t, item.result).tone}>
                        {validationLabel(t, item.result).label}
                      </Badge>
                      <span className="font-medium">
                        {format.list(
                          item.key
                            .split(":")
                            .map(
                              (key) =>
                                fields.data?.find((field) => field.key === key)
                                  ?.label ?? key,
                            ),
                          { type: "conjunction" },
                        )}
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
              {testConfiguration.isPending
                ? t("caseTypes.test.running")
                : t("caseTypes.test.run")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmailPreviewResult({ preview }: { preview: EmailPreview }) {
  const t = useTranslations();
  return (
    <div className="space-y-4">
      {preview.prompt_injection_detected && (
        <Alert variant="destructive">
          <AlertTitle>{t("caseTypes.preview.injectionTitle")}</AlertTitle>
          <AlertDescription>
            {t("caseTypes.preview.injectionDescription")}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.subject")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.subject || t("caseTypes.preview.noSubject")}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.sender")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.email.sender || t("caseTypes.preview.unknownSender")}
          </p>
        </div>
        <div className="rounded-lg border bg-background p-3">
          <p className="text-xs text-muted-foreground">
            {t("caseTypes.preview.extraction")}
          </p>
          <p className="mt-1 text-sm font-medium">
            {preview.metrics.provider
              ? t("caseTypes.preview.extractionBy", {
                  provider: preview.metrics.provider,
                  tokens: preview.metrics.tokens || 0,
                })
              : t("caseTypes.preview.extractionOff", {
                  tokens: preview.metrics.tokens || 0,
                })}
          </p>
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">
          {t("caseTypes.preview.values")}
        </h4>
        <div className="space-y-2">
          {preview.values.map((value) => {
            const source =
              value.source?.filename ||
              value.source?.type ||
              t("caseTypes.preview.noSource");
            return (
              <div
                key={value.key}
                className="flex flex-col gap-2 rounded-lg border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium">{value.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {value.source?.excerpt
                      ? t("caseTypes.preview.sourceExcerpt", {
                          source,
                          excerpt: value.source.excerpt,
                        })
                      : source}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="text-sm">
                    {value.found
                      ? String(
                          value.raw_value ||
                            t("caseTypes.preview.structuredValue"),
                        )
                      : t("caseTypes.preview.notFound")}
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
                    {t("caseTypes.preview.confidence", {
                      result: validationLabel(t, value.result).label,
                      percent: Math.round(value.confidence * 100),
                    })}
                  </Badge>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-medium">
          {t("caseTypes.preview.attachments")}
        </h4>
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
              {t("caseTypes.preview.noAttachments")}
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
  const t = useTranslations();
  const [name, setName] = useState(current.name);
  const [description, setDescription] = useState(current.description);
  const [responseTemplates, setResponseTemplates] = useState<
    Record<string, ResponseTemplate>
  >(() => ({
    ...defaultResponseTemplates(t),
    ...(current.response_templates || {}),
  }));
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
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("caseTypes.general.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.general.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormField label={t("common.name")}>
            <Input
              aria-label={t("caseTypes.general.nameLabel")}
              disabled={!editable}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>
          <FormField label={t("common.description")}>
            <Textarea
              aria-label={t("caseTypes.general.descriptionLabel")}
              disabled={!editable}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("caseTypes.replies.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.replies.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          {Object.entries(responseTemplates).map(([kind, template]) => (
            <div
              key={kind}
              className="space-y-3 rounded-xl border bg-muted/20 p-4"
            >
              <h3 className="font-medium">{replyLabel(t, kind)}</h3>
              <TemplateEditor
                id={`reply-${kind}`}
                name={replyLabel(t, kind)}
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
          <CardTitle>{t("caseTypes.decision.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.decision.description")}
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
          {t("caseTypes.general.saveAll")}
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
