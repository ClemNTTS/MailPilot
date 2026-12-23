"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "../api";
import { PageHeader } from "@/components/page-header";
import { ProcedureListCard } from "@/components/procedures/procedure-list-card";
import type { Procedure } from "@/components/procedures/procedure-model";
import { ProcedurePassagesDialog } from "@/components/procedures/procedure-passages-dialog";
import { ProcedureSearchCard } from "@/components/procedures/procedure-search-card";
import { ProcedureUploadCard } from "@/components/procedures/procedure-upload-card";
import { ProceduresIntroCard } from "@/components/procedures/procedures-intro-card";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";

export default function ProceduresPage() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const can = useCan();
  const manage = can("procedures.manage");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Procedure>();
  const [message, setMessage] = useState<string>();
  const [howOpen, setHowOpen] = useState(false);
  const procedures = useQuery({
    queryKey: ["procedures"],
    queryFn: () => api.get("/api/v1/procedures").then((page) => page.items),
    refetchInterval: 3000,
  });
  const chunks = useQuery({
    queryKey: ["procedure", selected?.id],
    queryFn: () =>
      api.get("/api/v1/procedures/{procedure_id}", {
        path: { procedure_id: selected?.id ?? "" },
      }),
    enabled: Boolean(selected),
  });
  const upload = useMutation({
    mutationFn: (data: FormData) =>
      api.post("/api/v1/procedures", { body: data }),
    onSuccess: async () => {
      setMessage(t("procedures.upload.received"));
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const search = useMutation({
    mutationFn: () =>
      api.post("/api/v1/procedures/search", { body: { query } }),
  });
  const reindex = useMutation({
    mutationFn: (id: string) =>
      api.post("/api/v1/procedures/{procedure_id}/reindex", {
        path: { procedure_id: id },
      }),
    onSuccess: async () => {
      setMessage(t("procedures.list.rereadRequested"));
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.delete("/api/v1/procedures/{procedure_id}", {
        path: { procedure_id: id },
      }),
    onSuccess: async () => {
      setSelected(undefined);
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const error =
    procedures.error ||
    upload.error ||
    search.error ||
    reindex.error ||
    remove.error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    upload.mutate(new FormData(event.currentTarget));
    event.currentTarget.reset();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("procedures.title")}
        description={t("procedures.description")}
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <ProceduresIntroCard howOpen={howOpen} setHowOpen={setHowOpen} />
      <div className={manage ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {manage && <ProcedureUploadCard upload={upload} submit={submit} />}
        <ProcedureSearchCard
          query={query}
          setQuery={setQuery}
          search={search}
        />
      </div>
      <ProcedureListCard
        procedures={procedures}
        manage={manage}
        can={can}
        setSelected={setSelected}
        reindex={reindex}
        remove={remove}
      />
      <ProcedurePassagesDialog
        selected={selected}
        setSelected={setSelected}
        chunks={chunks}
      />
    </div>
  );
}
