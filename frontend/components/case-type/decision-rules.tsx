"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";

export type DecisionRulesValue = Record<string, unknown>;

// The defaults the pipeline applies when a rule is left out.
const urgencies: Array<[key: string, fallback: string, label: string]> = [
  ["blocked_risk", "high", "Un contrôle bloque le dossier"],
  ["review_risk", "high", "Quelqu’un doit vérifier le dossier"],
  ["warning_risk", "medium", "Le dossier est prêt, avec un avertissement"],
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
}: {
  value: DecisionRulesValue;
  onChange: (value: DecisionRulesValue) => void;
  disabled?: boolean;
}) {
  const [advanced, setAdvanced] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const completeness = Number(value.minimum_completeness ?? 100);
  const set = (key: string, next: unknown) => {
    setAdvanced(undefined);
    setInvalid(false);
    onChange({ ...value, [key]: next });
  };
  const editAdvanced = (text: string) => {
    setAdvanced(text);
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || Array.isArray(parsed) || typeof parsed !== "object")
        throw new Error("not an object");
      setInvalid(false);
      onChange(parsed as DecisionRulesValue);
    } catch {
      setInvalid(true);
    }
  };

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
            aria-invalid={invalid}
            value={advanced ?? JSON.stringify(value, null, 2)}
            onChange={(event) => editAdvanced(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Sert notamment à changer la conséquence d’un contrôle précis
            (rule_outcomes).
          </p>
          {invalid && (
            <p className="text-xs text-destructive">
              Ce texte n’est pas valide : il n’est pas pris en compte tant qu’il
              n’est pas corrigé.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
