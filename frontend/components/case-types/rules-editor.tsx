"use client";

import { Plus, Undo2 } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";

import {
  ignoredRules,
  mergeExample,
  readRules,
  ruleErrors,
  ruleExamples,
} from "./validation-rules";

/** The JSON box of a field's checks, with what it is for and examples to insert in one click. */
export function RulesEditor({
  fieldType,
  rulesText,
  setRulesText,
  otherFields,
}: {
  fieldType: string;
  rulesText: string;
  setRulesText: (text: string) => void;
  /** The other fields of the case type, for the comparison example. */
  otherFields: Array<{ key: string; label: string }>;
}) {
  const reading = readRules(rulesText);
  const rules = reading.rules;
  const [lastValid, setLastValid] = useState(rules ? rulesText : "{}");
  const examples = ruleExamples(fieldType, otherFields);
  const problems = rules
    ? ruleErrors(rules, [...otherFields.map((item) => item.key)])
    : [];
  const ignored = rules ? ignoredRules(rules, fieldType) : [];

  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={reading.error ? true : undefined}>
        <FieldLabel htmlFor="field-rules">Règles de contrôle (JSON)</FieldLabel>
        <FieldDescription className="text-xs">
          Ce cadre contient, sous forme de texte codé, tous les contrôles
          appliqués à cette information. Les réglages du formulaire (réponses
          possibles, longueur, dates, « si la valeur semble fausse ») le
          remplissent pour vous : vous n’avez presque jamais à y toucher. Il
          sert seulement aux rares contrôles sans bouton, comme imposer le
          format exact d’une référence interne ou comparer deux informations
          entre elles.
        </FieldDescription>
        <Textarea
          id="field-rules"
          aria-label="Règles JSON"
          aria-invalid={reading.error ? true : undefined}
          className="min-h-28 font-mono text-xs"
          spellCheck={false}
          value={rulesText}
          onChange={(event) => {
            if (rules) setLastValid(rulesText);
            setRulesText(event.target.value);
          }}
        />
        {reading.error && (
          <>
            <FieldError className="text-xs">{reading.error}</FieldError>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => setRulesText(lastValid)}
            >
              <Undo2 data-icon="inline-start" />
              Revenir aux dernières règles valides
            </Button>
          </>
        )}
        {problems.length > 0 && (
          <FieldError className="text-xs">
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </FieldError>
        )}
        {ignored.length > 0 && (
          <p role="status" className="text-xs text-muted-foreground">
            Sans effet pour ce type d’information :{" "}
            <span className="font-mono">{ignored.join(", ")}</span>. MailPilot
            enregistre {ignored.length > 1 ? "ces règles" : "cette règle"} mais
            ne l’applique pas : vérifiez le nom dans la liste ci-dessous.
          </p>
        )}
      </Field>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">
          Les contrôles qui existent pour ce type d’information
        </p>
        <p className="text-xs text-muted-foreground">
          « Insérer » ajoute l’exemple dans le cadre ci-dessus ; remplacez
          ensuite les valeurs par les vôtres.
        </p>
        <ul className="flex flex-col gap-2">
          {examples.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-1.5 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{item.title}</p>
                {item.hasControl && (
                  <Badge variant="secondary">Déjà réglable plus haut</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{item.meaning}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1 font-mono text-xs break-all">
                  {JSON.stringify(item.example)}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Insérer l’exemple : ${item.title}`}
                  disabled={!rules || Boolean(item.unavailable)}
                  onClick={() =>
                    rules &&
                    setRulesText(
                      JSON.stringify(
                        mergeExample(rules, item.example),
                        null,
                        2,
                      ),
                    )
                  }
                >
                  <Plus data-icon="inline-start" />
                  Insérer
                </Button>
              </div>
              {item.unavailable && (
                <p className="text-xs text-muted-foreground">
                  {item.unavailable}
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Il n’existe pas de contrôle de valeur minimale ou maximale pour un
          nombre ou un montant, ni de date limite fixe : une règle absente de
          cette liste est enregistrée mais n’a aucun effet.
        </p>
      </div>
    </div>
  );
}
