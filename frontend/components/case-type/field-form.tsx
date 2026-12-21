"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RuleControls } from "@/components/case-types/rule-controls";
import { RulesEditor } from "@/components/case-types/rules-editor";
import { readRules } from "@/components/case-types/validation-rules";
import { fieldKey } from "@/lib/field-key";

export type FieldFormDraft = {
  key: string;
  label: string;
  description: string;
  ai_optimized_description?: string;
  field_type: string;
  required: boolean;
  accepted_sources: string[];
  allowed_document_types: string[];
  is_active: boolean;
};

const kinds: Array<[string, string, string]> = [
  ["text", "Un texte court", "Un nom, une référence, une ville"],
  ["long_text", "Un texte long", "Une description, un motif"],
  ["integer", "Un nombre entier", "Une quantité, un nombre de jours"],
  ["decimal", "Un montant ou un nombre à virgule", "1 250,40"],
  ["boolean", "Oui ou non", ""],
  ["date", "Une date", "12/03/2027"],
  ["datetime", "Une date et une heure", ""],
  ["email", "Une adresse e-mail", ""],
  ["phone", "Un numéro de téléphone", ""],
  ["iban", "Un IBAN", "MailPilot vérifie qu’il est valide"],
  ["registration_number", "Un numéro SIREN ou SIRET", ""],
  ["address", "Une adresse postale", ""],
  ["enum", "Un choix dans une liste", "Vous donnez les réponses possibles"],
  ["document", "Un document à fournir", "Un Kbis, un RIB, une attestation"],
  ["json", "Des données structurées (avancé)", ""],
];
const documents: Array<[string, string]> = [
  ["bank_details", "RIB ou attestation bancaire"],
  ["registration_proof", "Kbis ou justificatif d’immatriculation"],
  ["insurance_certificate", "Attestation d’assurance"],
  ["invoice", "Facture ou avoir"],
  ["quote", "Devis"],
  ["identity_document", "Pièce d’identité"],
  ["claim_report", "Déclaration de sinistre ou constat"],
  ["other", "Autre document"],
];
const failures: Array<[string, string]> = [
  ["human_review", "Demander à quelqu’un de vérifier"],
  ["blocked", "Bloquer le dossier"],
  ["warning", "Le signaler, sans bloquer"],
];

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
  // The identifier follows the name until someone edits it by hand.
  const [keyEdited, setKeyEdited] = useState(editing || keyLocked);
  const rules = readRules(rulesText).rules;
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
  const hint = kinds.find(([value]) => value === draft.field_type)?.[2];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Label htmlFor="field-label">Quelle information voulez-vous ?</Label>
        <Input
          id="field-label"
          aria-label="Libellé"
          placeholder="Par exemple : Raison sociale"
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
        <Label htmlFor="field-description">Comment la reconnaître ?</Label>
        <Textarea
          id="field-description"
          aria-label="Description métier"
          placeholder="Expliquez-le comme à un nouveau collègue : « Le nom officiel de la société, tel qu’il figure sur le Kbis. »"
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
            {improving ? "Reformulation…" : "Reformuler pour l’IA"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Facultatif : une consigne plus précise aide MailPilot à moins se
            tromper.
          </p>
        </div>
      </div>
      {draft.ai_optimized_description && (
        <div className="flex flex-col gap-2 rounded-xl border bg-primary/5 p-4">
          <Label htmlFor="field-optimized">
            Consigne reformulée, que vous pouvez corriger
          </Label>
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
        <Label htmlFor="field-kind">C’est…</Label>
        <NativeSelect
          id="field-kind"
          aria-label="Type de champ"
          value={draft.field_type}
          onChange={(event) =>
            setDraft({ ...draft, field_type: event.target.value })
          }
        >
          {kinds.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        {hint && <p className="text-xs text-muted-foreground">{hint}.</p>}
      </div>
      {draft.field_type === "enum" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="field-choices">Réponses possibles</Label>
          <Textarea
            id="field-choices"
            placeholder={"Une réponse par ligne\nVirement\nPrélèvement"}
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
          Certains réglages sont grisés : le texte codé des règles, tout en bas
          de ce formulaire, contient une erreur à corriger.
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          Où MailPilot peut-il la trouver ?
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
          Dans le texte de l’e-mail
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
          Dans les pièces jointes
        </Check>
        {!inEmail && !inAttachments && (
          <p className="text-xs text-muted-foreground">
            Rien de coché : MailPilot cherchera partout.
          </p>
        )}
      </fieldset>
      {inAttachments && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">
            Dans quelles pièces jointes ?
          </legend>
          <p className="mb-1 text-xs text-muted-foreground">
            Ne cochez rien pour les accepter toutes. Cocher « RIB » évite, par
            exemple, de lire un IBAN sur une facture.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {documents.map(([value, label]) => (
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
                {label}
              </Check>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
        <div>
          <Label htmlFor="field-required">Information indispensable</Label>
          <p className="mt-1 text-xs text-muted-foreground">
            Sans elle, le dossier reste incomplet et MailPilot la redemande au
            correspondant.
          </p>
        </div>
        <Switch
          id="field-required"
          aria-label="Ce champ est obligatoire"
          checked={draft.required}
          onCheckedChange={(required) => setDraft({ ...draft, required })}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="field-failure">
          Si la valeur trouvée semble fausse
        </Label>
        <NativeSelect
          id="field-failure"
          disabled={!rules}
          value={String(rules?.on_failure ?? "human_review")}
          onChange={(event) => setRule("on_failure", event.target.value)}
        >
          {failures.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </div>

      {editing && (
        <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
          <div>
            <Label htmlFor="field-active">Utiliser cette information</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              Désactivée, elle n’est plus recherchée mais reste dans
              l’historique.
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
          Réglages avancés
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            pour l’équipe technique
          </span>
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="field-key">Identifiant technique</Label>
            <Input
              id="field-key"
              aria-label="Clé technique"
              className="font-mono text-xs"
              value={draft.key}
              onChange={(event) => {
                setKeyEdited(true);
                setDraft({ ...draft, key: event.target.value });
              }}
            />
            <p className="text-xs text-muted-foreground">
              Créé à partir du nom. Il sert à l’API et aux modèles de documents
              : évitez de le changer une fois utilisé.
            </p>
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
