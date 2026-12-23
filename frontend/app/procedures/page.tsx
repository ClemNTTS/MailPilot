"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { useTranslations } from "use-intl";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { ProcedureListCard } from "@/components/procedures/procedure-list-card";
import type {
  Chunk,
  Citation,
  Procedure,
} from "@/components/procedures/procedure-model";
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
    queryFn: () => apiList<Procedure>("/api/v1/procedures"),
    refetchInterval: 3000,
  });
  const chunks = useQuery({
    queryKey: ["procedure", selected?.id],
    queryFn: () =>
      apiJson<{ chunks: Chunk[] }>(`/api/v1/procedures/${selected?.id}`),
    enabled: Boolean(selected),
  });
  const upload = useMutation({
    mutationFn: (data: FormData) =>
      apiJson("/api/v1/procedures", { method: "POST", body: data }),
    onSuccess: async () => {
      setMessage(t("procedures.upload.received"));
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const search = useMutation({
    mutationFn: () =>
      apiJson<{
        answer: string;
        citations: Citation[];
      }>("/api/v1/procedures/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
      }),
  });
  const reindex = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/procedures/${id}/reindex`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(t("procedures.list.rereadRequested"));
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/procedures/${id}`, { method: "DELETE" }),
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
