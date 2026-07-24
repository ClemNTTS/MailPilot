"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  FileSearch,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { FormEvent, useState } from "react";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

type Procedure = {
  id: string;
  name: string;
  filename: string;
  status: string;
  version?: number;
  security_status?: string;
  security_detail?: string;
};
type Citation = {
  chunk_id: string;
  procedure_id: string;
  excerpt: string;
  page?: number;
  score: number;
};
type Chunk = {
  id: string;
  content: string;
  page?: number;
  section?: string;
  chunk_index: number;
  embedding_model?: string;
};

export default function ProceduresPage() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Procedure>();
  const [message, setMessage] = useState<string>();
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
      setMessage("Document sécurisé. L’indexation continue en arrière-plan.");
      await queryClient.invalidateQueries({ queryKey: ["procedures"] });
    },
  });
  const search = useMutation({
    mutationFn: () =>
      apiJson<{
        answer: string;
        citations: Citation[];
        embedding_model?: string;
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
      setMessage("Réindexation mise en file.");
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
    <div className="space-y-6">
      <PageHeader
        eyebrow="RAG cité"
        title="Procédures internes"
        description="Importez les règles de l’entreprise et vérifiez les passages réellement utilisés par l’analyse."
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Importer une procédure</CardTitle>
            <CardDescription>
              PDF, DOCX, XLSX, TXT ou CSV. Le fichier est sécurisé avant
              indexation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label>Nom</Label>
                <Input
                  name="name"
                  required
                  placeholder="Ex. Contrôle des coordonnées bancaires"
                />
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Textarea
                  name="description"
                  placeholder="Contexte, portée et règles couvertes par cette procédure"
                />
              </div>
              <div className="space-y-2">
                <Label>Document</Label>
                <Input
                  name="file"
                  type="file"
                  required
                  accept=".pdf,.docx,.xlsx,.txt,.csv"
                />
              </div>
              <Button disabled={upload.isPending}>
                <Upload />
                {upload.isPending ? "Import…" : "Importer et indexer"}
              </Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Tester la recherche hybride</CardTitle>
            <CardDescription>
              Une réponse sans passage pertinent doit signaler « Source
              insuffisante ».
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Quelle règle s’applique ?"
              />
              <Button
                aria-label="Rechercher"
                disabled={!query.trim() || search.isPending}
                onClick={() => search.mutate()}
              >
                <Search />
              </Button>
            </div>
            {search.data && (
              <Alert>
                <FileSearch className="size-4" />
                <AlertTitle>{search.data.answer}</AlertTitle>
                <AlertDescription>
                  {search.data.embedding_model && (
                    <p className="mb-2 text-xs">
                      Modèle : {search.data.embedding_model}
                    </p>
                  )}
                  {search.data.citations.map((citation) => (
                    <blockquote
                      key={citation.chunk_id}
                      className="mt-2 rounded-lg bg-muted/60 p-3 text-sm italic"
                    >
                      « {citation.excerpt} »
                      <span className="mt-1 block text-xs not-italic">
                        Pertinence {Math.round(citation.score * 100)}%
                        {citation.page ? ` · page ${citation.page}` : ""}
                      </span>
                    </blockquote>
                  ))}
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Documents indexés</CardTitle>
          <CardDescription>
            Consultez les chunks, relancez l’indexation ou retirez une version
            de la recherche.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {procedures.isPending ? (
            [0, 1].map((item) => (
              <Skeleton key={item} className="h-16 rounded-xl" />
            ))
          ) : procedures.data?.filter((item) => item.status !== "deleted")
              .length ? (
            procedures.data
              .filter((item) => item.status !== "deleted")
              .map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex gap-3">
                    <BookOpen className="mt-1 size-5 text-primary" />
                    <div>
                      <p className="font-medium">{item.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.filename}
                        {item.version ? ` · version ${item.version}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge
                      variant={
                        item.status === "indexed" ? "success" : "secondary"
                      }
                    >
                      {item.status}
                    </Badge>
                    <Badge
                      variant={
                        item.security_status === "infected"
                          ? "destructive"
                          : "outline"
                      }
                      title={item.security_detail}
                    >
                      {item.security_status === "clean"
                        ? "Fichier sûr"
                        : item.security_status === "not_enabled"
                          ? "Antivirus désactivé"
                          : item.security_status === "infected"
                            ? "Infecté"
                            : "Analyse antivirus"}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelected(item)}
                    >
                      Voir les extraits
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        ["indexing", "queued"].includes(item.status) ||
                        reindex.isPending
                      }
                      onClick={() => reindex.mutate(item.id)}
                    >
                      <RefreshCw />
                      Réindexer
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() =>
                        confirm(
                          "Supprimer cette procédure de la recherche ?",
                        ) && remove.mutate(item.id)
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              ))
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Aucune procédure importée.
            </p>
          )}
        </CardContent>
      </Card>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Extraits — {selected?.name}</DialogTitle>
            <DialogDescription>
              Chaque conclusion du pipeline doit pointer vers l’un de ces
              passages.
            </DialogDescription>
          </DialogHeader>
          {chunks.isPending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : (
            <div className="space-y-3">
              {chunks.data?.chunks.map((chunk) => (
                <article key={chunk.id} className="rounded-xl border p-4">
                  <p className="font-medium">
                    Extrait {chunk.chunk_index + 1}
                    {chunk.page ? ` · page ${chunk.page}` : ""}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {chunk.content}
                  </p>
                  <p className="mt-2 text-xs text-primary">
                    {chunk.embedding_model || "Embedding en attente"}
                  </p>
                </article>
              ))}
              {!chunks.data?.chunks.length && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Aucun extrait indexé pour le moment.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
