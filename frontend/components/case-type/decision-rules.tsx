"use client";

import { useState } from "react";
import { useTranslations } from "use-intl";

import { readRules } from "@/components/case-types/validation-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";

export type DecisionRulesValue = Record<string, unknown>;

// The defaults the pipeline applies when a rule is left out.
const urgencies = [
  ["blocked_risk", "high"],
  ["review_risk", "high"],
  ["warning_risk", "medium"],
] as const;
// The only keys the server accepts (schemas.CaseTypeIn.valid_decision_rules).
const knownKeys = [
  "minimum_completeness",
  "rule_outcomes",
  "blocked_risk",
  "review_risk",
  "warning_risk",
  "off_topic_threshold",
  "off_topic_reply",
];
const levels = ["low", "medium", "high"] as const;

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
  const t = useTranslations("caseTypes.decision");
  // The shared rule helpers word their errors themselves: they take the root translator.
  const root = useTranslations();
  const [advanced, setAdvanced] = useState<string>();
  const [invalid, setInvalid] = useState<string>();
  const completeness = Number(value.minimum_completeness ?? 100);
  const offTopic = Number(value.off_topic_threshold ?? 40);
  const set = (key: string, next: unknown) => {
    setAdvanced(undefined);
    setInvalid(undefined);
    onChange({ ...value, [key]: next });
  };
  const editAdvanced = (text: string) => {
    setAdvanced(text);
    const reading = readRules(root, text);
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
        <Label htmlFor="rule-completeness">{t("completenessQuestion")}</Label>
        <div className="flex items-center gap-2 text-sm">
          {t.rich("completenessSentence", {
            input: () => (
              <Input
                id="rule-completeness"
                aria-label={t("completenessLabel")}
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
            ),
          })}
        </div>
        <p className="text-xs text-muted-foreground">{t("completenessHelp")}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="rule-off-topic">{t("offTopicQuestion")}</Label>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {t.rich("offTopicSentence", {
            input: () => (
              <Input
                id="rule-off-topic"
                aria-label={t("offTopicLabel")}
                aria-describedby="rule-off-topic-help"
                className="w-20"
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                max={100}
                disabled={disabled}
                value={String(Number.isFinite(offTopic) ? offTopic : 40)}
                onChange={(event) =>
                  set(
                    "off_topic_threshold",
                    Math.min(
                      100,
                      Math.max(0, Math.round(Number(event.target.value) || 0)),
                    ),
                  )
                }
              />
            ),
          })}
        </div>
        <p id="rule-off-topic-help" className="text-xs text-muted-foreground">
          {t("offTopicHelp")}
        </p>
        {(offTopic <= 0 || offTopic >= 100) && (
          <p role="status" className="text-xs font-medium text-warning">
            {t(offTopic <= 0 ? "offTopicOff" : "offTopicAll")}
          </p>
        )}
        <label className="mt-1 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            aria-describedby="rule-off-topic-reply-help"
            disabled={disabled}
            checked={value.off_topic_reply !== false}
            onChange={(event) => set("off_topic_reply", event.target.checked)}
          />
          {t("offTopicReply")}
        </label>
        <p
          id="rule-off-topic-reply-help"
          className="pl-6 text-xs text-muted-foreground"
        >
          {t("offTopicReplyHelp")}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t("urgencyQuestion")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {urgencies.map(([key, fallback]) => (
            <div key={key} className="flex flex-col gap-1.5">
              <Label htmlFor={`rule-${key}`} className="font-normal">
                {t(`urgency.${key}`)}
              </Label>
              <NativeSelect
                id={`rule-${key}`}
                aria-label={t("urgencyLabel", { label: t(`urgency.${key}`) })}
                disabled={disabled}
                value={String(value[key] ?? fallback)}
                onChange={(event) => set(key, event.target.value)}
              >
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {t(`level.${level}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ))}
        </div>
      </div>

      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">
          {t("advanced")}{" "}
          <span className="font-normal text-muted-foreground">
            {t("advancedAudience")}
          </span>
        </summary>
        <div className="mt-3 flex flex-col gap-1.5">
          <Label htmlFor="rule-advanced">{t("jsonLabel")}</Label>
          <Textarea
            id="rule-advanced"
            aria-label={t("jsonAriaLabel")}
            className="min-h-40 font-mono text-xs"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={Boolean(invalid)}
            value={advanced ?? JSON.stringify(value, null, 2)}
            onChange={(event) => editAdvanced(event.target.value)}
          />
          {invalid && (
            <p role="alert" className="text-xs text-destructive">
              {t("invalid", { error: invalid })}
            </p>
          )}
          {unknown.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              {t("unknownRule", {
                count: unknown.length,
                keys: unknown.join(", "),
              })}
            </p>
          )}
          <div className="flex flex-col gap-2 text-xs text-muted-foreground">
            <p>{t("helpSettings")}</p>
            <p>
              {t.rich("helpOutcomes", {
                em: (chunks) => <em>{chunks}</em>,
              })}
            </p>
            {example && (
              <div className="flex flex-wrap items-center gap-2">
                <span>{t("example", { label: example.label })}</span>
                <code className="rounded-md bg-muted px-2 py-1 font-mono break-all">
                  {JSON.stringify({
                    rule_outcomes: { [`format:${example.key}`]: "warning" },
                  })}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t("insertExample")}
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
                  {t("insert")}
                </Button>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
