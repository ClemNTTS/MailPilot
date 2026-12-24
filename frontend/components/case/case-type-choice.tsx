"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Shapes } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import type { Detail } from "@/components/case/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";

/**
 * The case type of a case whose mailbox opens several: to choose when the AI engine was
 * not sure, to correct when it was wrong. Nothing is shown for a mailbox with one type.
 */
export function CaseTypeChoice({
  data,
  mayDecide,
}: {
  data: Detail;
  mayDecide: boolean;
}) {
  const t = useTranslations("cases.detail.caseType");
  const queryClient = useQueryClient();
  const id = data.case.id;
  const toChoose = data.case.type_choice === "to_choose";
  const options = useQuery({
    queryKey: ["case-type-options", id],
    queryFn: () =>
      api.get("/api/v1/cases/{case_id}/case-type-options", {
        path: { case_id: id },
      }),
  });
  const current = options.data?.find((item) => item.current);
  const [selected, setSelected] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setSelected(toChoose ? "" : (current?.id ?? ""));
  }, [toChoose, current?.id]);
  const choose = useMutation({
    mutationFn: () =>
      api.put("/api/v1/cases/{case_id}/case-type", {
        path: { case_id: id },
        body: { case_type_id: selected },
      }),
    onSuccess: async () => {
      toast.success(t("done"));
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["case-detail", id] });
      await queryClient.invalidateQueries({
        queryKey: ["case-type-options", id],
      });
      const title = document.querySelector<HTMLElement>("h1");
      title?.setAttribute("tabindex", "-1");
      title?.focus();
    },
    onError: (error) => toast.error(error.message),
  });
  const decided = ["approved", "rejected", "completed"].includes(
    data.case.status,
  );
  if (!options.data || options.data.length < 2) return null;
  if (!toChoose && (!mayDecide || decided)) return null;

  const form = (
    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor="case-type-choice">{t("label")}</Label>
        <NativeSelect
          id="case-type-choice"
          aria-describedby="case-type-choice-help"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="" disabled>
            {t("placeholder")}
          </option>
          {options.data.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Button
        disabled={
          !selected ||
          choose.isPending ||
          (!toChoose && selected === current?.id)
        }
        onClick={() => {
          // Choosing erases nothing; changing does, and asks first.
          if (toChoose || window.confirm(t("confirm"))) choose.mutate();
        }}
      >
        {t(toChoose ? "choose" : "change")}
      </Button>
    </div>
  );

  if (toChoose)
    return (
      <Alert className="mb-4">
        <Shapes />
        <AlertTitle>{t("title")}</AlertTitle>
        <AlertDescription className="min-w-0">
          <p>{t("text")}</p>
          {mayDecide ? (
            <>
              <p id="case-type-choice-help" className="mt-2">
                {t("help")}
              </p>
              {form}
            </>
          ) : (
            <p className="mt-2 text-muted-foreground">{t("waiting")}</p>
          )}
        </AlertDescription>
      </Alert>
    );

  return (
    <div className="mb-4 rounded-xl border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          {t(data.case.type_choice === "ai" ? "byEngine" : "byPerson", {
            name: current?.name ?? "",
          })}
        </p>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t("correct")}
        </Button>
      </div>
      {open && (
        <>
          <p id="case-type-choice-help" className="mt-2 text-muted-foreground">
            {t("changeHelp")}
          </p>
          {form}
        </>
      )}
    </div>
  );
}
