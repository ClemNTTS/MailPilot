"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";

import { api, apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { SandboxDebuggerCard } from "@/components/sandbox/sandbox-debugger-card";
import { SandboxFormCard } from "@/components/sandbox/sandbox-form-card";
import { SandboxHistoryCard } from "@/components/sandbox/sandbox-history-card";
import {
  formSchema,
  sampleBody,
  sampleSender,
  type AttachmentInput,
  type FormValues,
  type SandboxComparison,
  type SandboxRun,
} from "@/components/sandbox/sandbox-model";
import { useCan } from "@/components/session";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export default function SandboxPage() {
  const t = useTranslations();
  const schema = useMemo(() => formSchema(t), [t]);
  const queryClient = useQueryClient();
  const can = useCan();
  // Without this right the page shows past trials only.
  const run = can("sandbox.run");
  const [attachments, setAttachments] = useState<AttachmentInput[]>([]);
  const [selected, setSelected] = useState<SandboxRun>();
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      case_type_id: "",
      name: t("sandbox.defaults.name"),
      sender: sampleSender,
      subject: t("sandbox.defaults.subject"),
      body: sampleBody,
      raw_eml: "",
      service_mode: "simulated",
    },
  });
  const caseTypes = useQuery({
    queryKey: ["case-types", "sandbox"],
    queryFn: async () =>
      (
        await api.get("/api/v1/case-types", {
          query: { include_history: true, page_size: 100 },
        })
      ).items,
    enabled: run && can("case_types.view"),
  });
  const runs = useQuery({
    queryKey: ["sandbox-runs"],
    // CONTRACT: GET /api/v1/sandbox/runs — result_snapshot is a free dict; the screens read its values, validations, timeline, completeness, decision, reply_preview, rag, safety, execution…
    queryFn: () => apiList<SandboxRun>("/api/v1/sandbox/runs?page_size=50"),
  });
  const create = useMutation({
    mutationFn: (values: FormValues) =>
      // CONTRACT: POST /api/v1/sandbox/runs — result_snapshot is a free dict (as above)
      apiJson<SandboxRun>("/api/v1/sandbox/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...values, attachments }),
      }),
    onSuccess: async (run) => {
      setSelected(run);
      await queryClient.invalidateQueries({ queryKey: ["sandbox-runs"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.delete("/api/v1/sandbox/runs/{run_id}", { path: { run_id: id } }),
    onSuccess: async (_, id) => {
      if (selected?.id === id) setSelected(undefined);
      setCompareIds((items) => items.filter((item) => item !== id));
      await queryClient.invalidateQueries({ queryKey: ["sandbox-runs"] });
    },
  });
  const comparison = useQuery({
    queryKey: ["sandbox-comparison", ...compareIds],
    queryFn: () =>
      // CONTRACT: GET /api/v1/sandbox/compare/{left_id}/{right_id} — changes[] are free dicts; the screen reads key, before and after (two values of a trial)
      apiJson<SandboxComparison>(
        `/api/v1/sandbox/compare/${compareIds[0]}/${compareIds[1]}`,
      ),
    enabled: compareIds.length === 2,
  });

  async function importEml(file?: File) {
    if (!file) return;
    const raw = await file.text();
    form.setValue("raw_eml", raw, { shouldValidate: true });
    form.setValue("name", file.name.replace(/\.eml$/i, ""));
  }

  async function importAttachments(files?: FileList | null) {
    if (!files) return;
    const next = await Promise.all(
      Array.from(files).map(async (file) => ({
        filename: file.name,
        mime_type: file.type || "application/octet-stream",
        extracted_text: file.type.startsWith("text/") ? await file.text() : "",
      })),
    );
    setAttachments(next);
  }

  function toggleCompare(id: string) {
    setCompareIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current.slice(-1), id],
    );
  }

  return (
    <main>
      <PageHeader
        eyebrow={t("sandbox.eyebrow")}
        title={t("sandbox.title")}
        description={
          run ? t("sandbox.descriptionRun") : t("sandbox.descriptionView")
        }
      />

      <Alert className="mb-6 border-success/30 bg-success/10">
        <ShieldCheck className="h-4 w-4 text-success" />
        <AlertTitle>{t("sandbox.isolated.title")}</AlertTitle>
        <AlertDescription>{t("sandbox.isolated.description")}</AlertDescription>
      </Alert>

      <div
        className={
          run
            ? "grid gap-6 xl:grid-cols-[minmax(21rem,0.8fr)_minmax(0,1.2fr)]"
            : "grid gap-6"
        }
      >
        {run && (
          <SandboxFormCard
            form={form}
            caseTypes={caseTypes.data}
            create={create}
            attachments={attachments}
            importEml={importEml}
            importAttachments={importAttachments}
          />
        )}

        <SandboxDebuggerCard selected={selected} />
      </div>

      <SandboxHistoryCard
        runs={runs.data}
        selected={selected}
        setSelected={setSelected}
        compareIds={compareIds}
        toggleCompare={toggleCompare}
        run={run}
        remove={remove}
        comparison={comparison.data}
      />
    </main>
  );
}
