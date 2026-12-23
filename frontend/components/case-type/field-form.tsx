"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RuleControls } from "@/components/case-types/rule-controls";
import { RulesEditor } from "@/components/case-types/rules-editor";
import { readRules } from "@/components/case-types/validation-rules";
import type { components } from "@/lib/api-schema";
import { fieldKey } from "@/lib/field-key";

export type FieldFormDraft = {
  key: string;
  label: string;
  description: string;
  ai_optimized_description?: string;
  field_type: components["schemas"]["FieldOut"]["field_type"];
  required: boolean;
  accepted_sources: string[];
  allowed_document_types: string[];
  is_active: boolean;
};

// Each list names the keys that have a text in `messages/*/caseTypes.json` (form.*).
const kinds = [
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
// The kinds that come with an example or a word of explanation.
const hinted = [
  "text",
  "long_text",
  "integer",
  "decimal",
  "date",
  "iban",
  "enum",
  "document",
] as const;
const documents = [
  "bank_details",
  "registration_proof",
  "insurance_certificate",
  "invoice",
  "quote",
  "identity_document",
  "claim_report",
  "other",
] as const;
const failures = ["human_review", "blocked", "warning"] as const;

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {children}
    </label>
  );
}

/** The field dialog, worded for someone who has never seen a data model. */
export function FieldForm<Draft extends FieldFormDraft>({
  draft,
  setDraft,
  rulesText,
  setRulesText,
  editing,
  takenKeys,
  otherFields = [],
  keyLocked = false,
  improving,
  onImprove,
}: {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  rulesText: string;
  setRulesText: (text: string) => void;
  editing: boolean;
  takenKeys: string[];
  /** The other fields of the case type: a comparison rule can point to them. */
  otherFields?: Array<{ key: string; label: string }>;
  /** The identifier comes from elsewhere (a template variable): renaming must not change it. */
  keyLocked?: boolean;
  improving: boolean;
  onImprove: () => void;
}) {
  const t = useTranslations("caseTypes.form");
  const root = useTranslations();
  // The identifier follows the name until someone edits it by hand.
  const [keyEdited, setKeyEdited] = useState(editing || keyLocked);
  const rules = readRules(root, rulesText).rules;
  const setRules = (patch: Record<string, unknown>) => {
    const next = { ...(rules ?? {}) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    setRulesText(JSON.stringify(next, null, 2));
  };
  const setRule = (key: string, value: unknown) => setRules({ [key]: value });
  const has = (list: string[], value: string) => list.includes(value);
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...new Set([...list, value])] : list.filter((item) => item !== value);
  const inEmail =
    has(draft.accepted_sources, "email_body") ||
    has(draft.accepted_sources, "email");
  const inAttachments = has(draft.accepted_sources, "attachment");
  const choices = Array.isArray(rules?.allowed_values)
    ? (rules.allowed_values as unknown[]).map(String)
    : [];
  const hint = hinted.find((value) => value === draft.field_type);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Label htmlFor="field-label">{t("labelQuestion")}</Label>
        <Input
          id="field-label"
          aria-label={t("labelAriaLabel")}
          placeholder={t("labelPlaceholder")}
          value={draft.label}
          onChange={(event) => {
            const label = event.target.value;
            setDraft({
              ...draft,
              label,
              key: keyEdited ? draft.key : fieldKey(label, takenKeys),
            });
          }}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="field-description">{t("descriptionQuestion")}</Label>
        <Textarea
          id="field-description"
          aria-label={t("descriptionAriaLabel")}
          placeholder={t("descriptionPlaceholder")}
          value={draft.description}
          onChange={(event) =>
            setDraft({ ...draft, description: event.target.value })
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!draft.description.trim() || improving}
            onClick={onImprove}
          >
            <Sparkles data-icon="inline-start" />
            {improving ? t("rephrasing") : t("rephrase")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("rephraseHelp")}</p>
        </div>
      </div>
      {draft.ai_optimized_description && (
        <div className="flex flex-col gap-2 rounded-xl border bg-primary/5 p-4">
          <Label htmlFor="field-optimized">{t("rephrasedLabel")}</Label>
          <Textarea
            id="field-optimized"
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

      <div className="flex flex-col gap-2">
        <Label htmlFor="field-kind">{t("kindQuestion")}</Label>
        <NativeSelect
          id="field-kind"
          aria-label={t("kindAriaLabel")}
          value={draft.field_type}
          onChange={(event) => {
            const kind = kinds.find((value) => value === event.target.value);
            if (kind) setDraft({ ...draft, field_type: kind });
          }}
        >
          {kinds.map((value) => (
            <option key={value} value={value}>
              {t(`kind.${value}`)}
            </option>
          ))}
        </NativeSelect>
        {hint && (
          <p className="text-xs text-muted-foreground">
            {t(`kindHint.${hint}`)}
          </p>
        )}
      </div>
      {draft.field_type === "enum" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="field-choices">{t("choices")}</Label>
          <Textarea
            id="field-choices"
            placeholder={t("choicesPlaceholder")}
            disabled={!rules}
            value={choices.join("\n")}
            onChange={(event) =>
              setRule(
                "allowed_values",
                event.target.value.split("\n").map((item) => item.trimStart()),
              )
            }
            onBlur={() =>
              setRule(
                "allowed_values",
                choices.map((item) => item.trim()).filter(Boolean),
              )
            }
          />
        </div>
      )}
      <RuleControls
        fieldType={draft.field_type}
        rules={rules}
        setRules={setRules}
      />
      {!rules && (
        <p role="alert" className="text-xs text-destructive">
          {t("rulesBroken")}
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          {t("sourcesQuestion")}
        </legend>
        <Check
          checked={inEmail}
          onChange={(on) =>
            setDraft({
              ...draft,
              accepted_sources: toggle(
                draft.accepted_sources.filter((item) => item !== "email"),
                "email_body",
                on,
              ),
            })
          }
        >
          {t("inEmail")}
        </Check>
        <Check
          checked={inAttachments}
          onChange={(on) =>
            setDraft({
              ...draft,
              accepted_sources: toggle(
                draft.accepted_sources,
                "attachment",
                on,
              ),
            })
          }
        >
          {t("inAttachments")}
        </Check>
        {!inEmail && !inAttachments && (
          <p className="text-xs text-muted-foreground">{t("anywhere")}</p>
        )}
      </fieldset>
      {inAttachments && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">
            {t("documentsQuestion")}
          </legend>
          <p className="mb-1 text-xs text-muted-foreground">
            {t("documentsHelp")}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {documents.map((value) => (
              <Check
                key={value}
                checked={has(draft.allowed_document_types, value)}
                onChange={(on) =>
                  setDraft({
                    ...draft,
                    allowed_document_types: toggle(
                      draft.allowed_document_types,
                      value,
                      on,
                    ),
                  })
                }
              >
                {t(`document.${value}`)}
              </Check>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
        <div>
          <Label htmlFor="field-required">{t("required")}</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("requiredHelp")}
          </p>
        </div>
        <Switch
          id="field-required"
          aria-label={t("requiredAriaLabel")}
          checked={draft.required}
          onCheckedChange={(required) => setDraft({ ...draft, required })}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="field-failure">{t("failureQuestion")}</Label>
        <NativeSelect
          id="field-failure"
          disabled={!rules}
          value={String(rules?.on_failure ?? "human_review")}
          onChange={(event) => setRule("on_failure", event.target.value)}
        >
          {failures.map((value) => (
            <option key={value} value={value}>
              {t(`failure.${value}`)}
            </option>
          ))}
        </NativeSelect>
      </div>

      {editing && (
        <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
          <div>
            <Label htmlFor="field-active">{t("active")}</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("activeHelp")}
            </p>
          </div>
          <Switch
            id="field-active"
            checked={draft.is_active}
            onCheckedChange={(is_active) => setDraft({ ...draft, is_active })}
          />
        </div>
      )}

      <details
        className="rounded-xl border p-3"
        // An unreadable rules text must be seen: it greys out controls and blocks saving.
        open={rules ? undefined : true}
      >
        <summary className="cursor-pointer text-sm font-medium">
          {t("advanced")}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {t("advancedAudience")}
          </span>
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="field-key">{t("key")}</Label>
            <Input
              id="field-key"
              aria-label={t("keyAriaLabel")}
              className="font-mono text-xs"
              value={draft.key}
              onChange={(event) => {
                setKeyEdited(true);
                setDraft({ ...draft, key: event.target.value });
              }}
            />
            <p className="text-xs text-muted-foreground">{t("keyHelp")}</p>
          </div>
          <RulesEditor
            fieldType={draft.field_type}
            rulesText={rulesText}
            setRulesText={setRulesText}
            otherFields={otherFields}
          />
        </div>
      </details>
    </div>
  );
}
