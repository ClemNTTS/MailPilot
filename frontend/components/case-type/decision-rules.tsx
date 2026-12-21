"use client";

import { useState } from "react";

import { readRules } from "@/components/case-types/validation-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";

export type DecisionRulesValue = Record<string, unknown>;

// The defaults the pipeline applies when a rule is left out.
const urgencies: Array<[key: string, fallback: string, label: string]> = [
  ["blocked_risk", "high", "Un contrôle bloque le dossier"],
  ["review_risk", "high", "Quelqu’un doit vérifier le dossier"],
  ["warning_risk", "medium", "Un avertissement demande une décision"],
];
// The only keys the server accepts (schemas.CaseTypeIn.valid_decision_rules).
const knownKeys = [
  "minimum_completeness",
  "rule_outcomes",
  "blocked_risk",
  "review_risk",
  "warning_risk",
];
const levels: Array<[value: string, label: string]> = [
  ["low", "Faible"],
  ["medium", "Moyenne"],
  ["high", "Élevée"],
];

export function DecisionRules({
  value,
  onChange,
  disabled,
  fields = [],
}: {
  value: DecisionRulesValue;
  onChange: (value: DecisionRulesValue) => void;
  disabled?: boolean;
  /** The fields of the case type, to show a real example of a per-check consequence. */
  fields?: Array<{ key: string; label: string }>;
}) {
  const [advanced, setAdvanced] = useState<string>();
  const [invalid, setInvalid] = useState<string>();
  const completeness = Number(value.minimum_completeness ?? 100);
  const set = (key: string, next: unknown) => {
    setAdvanced(undefined);
    setInvalid(undefined);
    onChange({ ...value, [key]: next });
  };
  const editAdvanced = (text: string) => {
    setAdvanced(text);
    const reading = readRules(text);
    setInvalid(reading.error);
    if (reading.rules) onChange(reading.rules);
  };
  const unknown = Object.keys(value).filter((key) => !knownKeys.includes(key));
  const example = fields[0];
  const outcomes =
    value.rule_outcomes && typeof value.rule_outcomes === "object"
      ? (value.rule_outcomes as Record<string, unknown>)
      : {};

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="rule-completeness">
          Quand un dossier est-il considéré comme complet ?
        </Label>
        <div className="flex items-center gap-2 text-sm">
          <span>Quand au moins</span>
          <Input
            id="rule-completeness"
            aria-label="Part des informations indispensables requise"
            className="w-20"
            type="number"
            min={0}
            max={100}
            disabled={disabled}
            value={Number.isFinite(completeness) ? completeness : 100}
            onChange={(event) =>
              set(
                "minimum_completeness",
                Math.min(100, Math.max(0, Number(event.target.value) || 0)),
              )
            }
          />
          <span>% des informations indispensables sont réunies.</span>
        </div>
        <p className="text-xs text-muted-foreground">
          À 100 %, il ne doit en manquer aucune. En dessous du seuil, MailPilot
          redemande ce qui manque au correspondant.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">
          Quelle urgence afficher aux gestionnaires ?
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {urgencies.map(([key, fallback, label]) => (
            <div key={key} className="flex flex-col gap-1.5">
              <Label htmlFor={`rule-${key}`} className="font-normal">
                {label}
              </Label>
              <NativeSelect
                id={`rule-${key}`}
                aria-label={`Urgence : ${label}`}
                disabled={disabled}
                value={String(value[key] ?? fallback)}
                onChange={(event) => set(key, event.target.value)}
              >
                {levels.map(([level, name]) => (
                  <option key={level} value={level}>
                    {name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ))}
        </div>
      </div>

      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">
          Réglages avancés{" "}
          <span className="font-normal text-muted-foreground">
            pour l’équipe technique
          </span>
        </summary>
        <div className="mt-3 flex flex-col gap-1.5">
          <Label htmlFor="rule-advanced">Règles complètes (JSON)</Label>
          <Textarea
            id="rule-advanced"
            aria-label="Règles de décision JSON"
            className="min-h-40 font-mono text-xs"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={Boolean(invalid)}
            value={advanced ?? JSON.stringify(value, null, 2)}
            onChange={(event) => editAdvanced(event.target.value)}
          />
          {invalid && (
            <p role="alert" className="text-xs text-destructive">
              {invalid} Tant que ce n’est pas corrigé, ce texte n’est pas pris
              en compte.
            </p>
          )}
          {unknown.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              Règle inconnue : {unknown.join(", ")}. L’enregistrement sera
              refusé tant qu’elle est présente.
            </p>
          )}
          <div className="flex flex-col gap-2 text-xs text-muted-foreground">
            <p>
              Ce cadre montre, sous forme de texte codé, les réglages ci-dessus
              : le seuil de complétude (minimum_completeness, de 0 à 100) et les
              trois urgences (blocked_risk, review_risk, warning_risk, qui
              valent « low », « medium » ou « high »). Vous n’avez pas besoin
              d’y toucher pour les changer.
            </p>
            <p>
              Il ne sert qu’à une chose sans bouton : changer la conséquence
              d’un contrôle précis, avec « rule_outcomes ». À gauche le nom du
              contrôle, à droite sa nouvelle conséquence : « pass » (ne plus en
              tenir compte), « warning » (signaler), « human_review » (faire
              vérifier) ou « blocked » (bloquer). Les noms de contrôle : «
              format:
              <em>identifiant du champ</em> » pour le format d’un champ, «
              required_fields » pour les informations indispensables manquantes,
              « rib_holder_company_match » pour le titulaire du RIB. Les
              contrôles de sécurité (fichier infecté, tentative de manipulation)
              ne peuvent pas être assouplis.
            </p>
            {example && (
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  Exemple : un format incorrect de « {example.label} » est
                  seulement signalé.
                </span>
                <code className="rounded-md bg-muted px-2 py-1 font-mono break-all">
                  {JSON.stringify({
                    rule_outcomes: { [`format:${example.key}`]: "warning" },
                  })}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="Insérer l’exemple de conséquence d’un contrôle"
                  disabled={disabled || Boolean(invalid)}
                  onClick={() => {
                    setAdvanced(undefined);
                    onChange({
                      ...value,
                      rule_outcomes: {
                        ...outcomes,
                        [`format:${example.key}`]: "warning",
                      },
                    });
                  }}
                >
                  Insérer
                </Button>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
