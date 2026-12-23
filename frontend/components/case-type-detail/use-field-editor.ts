"use client";

import { type Dispatch, type SetStateAction, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTranslations } from "use-intl";
import { api, apiJson } from "@/app/api";
import {
  type FieldSuggestion,
  fieldFromSuggestion,
  originLabel,
} from "@/components/case-types/field-suggestions";
import {
  readRules,
  ruleErrors,
} from "@/components/case-types/validation-rules";

import { emptyField } from "./labels";
import type { Field, FieldDraft } from "./types";

export function useFieldEditor({
  id,
  fields,
  refresh,
  setMessage,
}: {
  id: string;
  fields: { data?: Field[] };
  refresh: () => Promise<void>;
  setMessage: Dispatch<SetStateAction<string | undefined>>;
}) {
  const t = useTranslations();
  const [fieldDialog, setFieldDialog] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [draft, setDraft] = useState<FieldDraft>(emptyField);
  const [rulesText, setRulesText] = useState("{}");
  // Set when the form was opened from a template variable: where it comes from.
  const [reusedFrom, setReusedFrom] = useState<string>();
  const [formSeed, setFormSeed] = useState(0);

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
      // CONTRACT: POST /api/v1/case-types/{case_type_id}/fields, PATCH /api/v1/fields/{field_id} — FieldIn.field_type is a closed list; the form (components/case-type/field-form.tsx) holds it as a string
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
      // CONTRACT: GET /api/v1/case-types/{case_type_id}/field-suggestions — field_type is a string, where FieldIn (this body) wants one of its closed list
      await apiJson(`/api/v1/case-types/${id}/fields`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(field),
      });
      return { suggestion, droppedChecks };
    },
    onSuccess: async ({ suggestion, droppedChecks }) => {
      const origin = suggestion.origins?.[0]?.name;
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
      api.post("/api/v1/fields/optimize-description", {
        body: {
          description: draft.description,
          label: draft.label,
          field_type: draft.field_type,
        },
      }),
    onSuccess: (result) =>
      setDraft((current) => ({
        ...current,
        ai_optimized_description: result.proposal || current.description,
      })),
  });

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
      (suggestion.origins ?? [])
        .map((origin) => originLabel(t, origin))
        .join(" · "),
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
    await api.delete("/api/v1/fields/{field_id}", {
      path: { field_id: field.id },
    });
    setMessage(t("caseTypes.fields.deleted"));
    await refresh();
  }

  async function move(index: number, direction: -1 | 1) {
    const all = fields.data || [];
    const target = index + direction;
    if (target < 0 || target >= all.length) return;
    // The field goes back as it came, its place aside; its id is in the address.
    const { id: firstId, ...first } = all[index];
    const { id: secondId, ...second } = all[target];
    await Promise.all([
      api.patch("/api/v1/fields/{field_id}", {
        path: { field_id: firstId },
        body: { ...first, order_index: second.order_index },
      }),
      api.patch("/api/v1/fields/{field_id}", {
        path: { field_id: secondId },
        body: { ...second, order_index: first.order_index },
      }),
    ]);
    await refresh();
  }

  return {
    fieldDialog,
    setFieldDialog,
    editingId,
    draft,
    setDraft,
    rulesText,
    setRulesText,
    reusedFrom,
    formSeed,
    saveField,
    addSuggestion,
    optimize,
    pickSuggestion,
    openField,
    remove,
    move,
  };
}

export type FieldEditor = ReturnType<typeof useFieldEditor>;
