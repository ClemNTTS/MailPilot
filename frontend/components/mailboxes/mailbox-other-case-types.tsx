"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { type UseFormReturn } from "react-hook-form";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { CaseType, FormValues } from "./mailbox-model";

/**
 * The other case types a mailbox may open. As soon as one is ticked, the person is told
 * what it costs: an AI call per new conversation, and a choice left to somebody whenever
 * that call is not sure enough.
 */
export function MailboxOtherCaseTypes({
  form,
  caseTypes,
}: {
  form: UseFormReturn<FormValues>;
  caseTypes: CaseType[] | undefined;
}) {
  const t = useTranslations("mailboxes.form.otherTypes");
  const first = form.watch("case_type_id");
  const others = form.watch("additional_case_type_ids") ?? [];
  const offered = (caseTypes ?? []).filter((item) => item.id !== first);
  // The first type becomes one that was ticked: the former first one takes its place,
  // so the mailbox keeps opening the same types.
  const previous = useRef(first);
  useEffect(() => {
    const before = previous.current;
    previous.current = first;
    if (!before || before === first || !others.includes(first)) return;
    form.setValue(
      "additional_case_type_ids",
      others.map((id) => (id === first ? before : id)),
      { shouldDirty: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
  if (!first || offered.length === 0) return null;
  const chosen = others.filter((id) => offered.some((item) => item.id === id));
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((other) => other !== id);
    form.setValue("additional_case_type_ids", next, { shouldDirty: true });
    // The certainty is asked only while several types are open: hidden, it must not
    // keep a value that stops the form from being saved.
    if (next.length === 0)
      form.setValue("routing_threshold", 70, { shouldValidate: true });
  };
  const invalid = form.formState.errors.routing_threshold;
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t("legend")}</legend>
      <p className="text-sm text-muted-foreground">{t("help")}</p>
      <div className="flex flex-col gap-2">
        {offered.map((item) => (
          <label key={item.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={chosen.includes(item.id)}
              onChange={(event) => toggle(item.id, event.target.checked)}
            />
            {item.name}
          </label>
        ))}
      </div>
      {chosen.length > 0 && (
        <>
          <Alert>
            <TriangleAlert />
            <AlertTitle>{t("warningTitle")}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-4">
                <li>{t("warningCall")}</li>
                <li>{t("warningPerson")}</li>
                <li>{t("warningNoEngine")}</li>
              </ul>
            </AlertDescription>
          </Alert>
          <div className="space-y-2">
            <Label htmlFor="mailbox-routing-threshold">{t("threshold")}</Label>
            <div className="flex items-center gap-2 text-sm">
              <Input
                id="mailbox-routing-threshold"
                className="w-24"
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                aria-describedby="mailbox-routing-threshold-help mailbox-routing-threshold-error"
                aria-invalid={Boolean(invalid)}
                {...form.register("routing_threshold", { valueAsNumber: true })}
              />
              {t("percent")}
            </div>
            <p
              id="mailbox-routing-threshold-help"
              className="text-sm text-muted-foreground"
            >
              {t("thresholdHelp")}
            </p>
            <p
              id="mailbox-routing-threshold-error"
              role="alert"
              className="text-sm text-destructive empty:hidden"
            >
              {invalid ? t("thresholdInvalid") : ""}
            </p>
          </div>
        </>
      )}
    </fieldset>
  );
}
