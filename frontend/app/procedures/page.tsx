"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChevronDown,
  FileSearch,
  Lightbulb,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { FormEvent, useState } from "react";
import { useTranslations } from "use-intl";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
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
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
};

/** Where a document stands, in plain words. An unknown status is shown as received. */
const documentStatus = {
  queued: "secondary",
  indexing: "secondary",
  indexed: "success",
  superseded: "outline",
  quarantined: "destructive",
  failed: "destructive",
} as const;
const isDocumentStatus = (
  status: string,
): status is keyof typeof documentStatus =>
  Object.hasOwn(documentStatus, status);

/** How the antivirus check of a file went; anything unknown is still being scanned. */
const securityStatus = {
  clean: "clean",
  not_enabled: "notEnabled",
  infected: "infected",
} as const;
const securityKey = (status?: string) =>
  status !== undefined && Object.hasOwn(securityStatus, status)
    ? securityStatus[status as keyof typeof securityStatus]
    : "scanning";

// The texts are in the message files, under `procedures.intro`.
const usefulDocuments = [
  "bankDetails",
  "invoices",
  "supplierAccount",
  "thresholds",
  "fraud",
] as const;
const steps = ["import", "read", "search", "decide", "update"] as const;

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
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="size-4 text-primary" />
            <span>{t("procedures.intro.title")}</span>
          </CardTitle>
          <CardDescription>{t("procedures.intro.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="text-sm">
            <p className="font-medium">{t("procedures.intro.examplesTitle")}</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {usefulDocuments.map((item) => (
                <li key={item}>{t(`procedures.intro.examples.${item}`)}</li>
              ))}
            </ul>
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              aria-expanded={howOpen}
              aria-controls="how-it-works"
              onClick={() => setHowOpen((open) => !open)}
            >
              {t("procedures.intro.how")}
              <ChevronDown
                data-icon="inline-end"
                className={howOpen ? "rotate-180" : undefined}
              />
            </Button>
          </div>
          {howOpen && (
            <ol id="how-it-works" className="flex flex-col gap-3 text-sm">
              {steps.map((step, index) => (
                <li key={step} className="flex gap-3">
                  <Badge variant="secondary" className="mt-0.5 h-fit">
                    {index + 1}
                  </Badge>
                  <div>
                    <p className="font-medium">
                      {t(`procedures.intro.steps.${step}.title`)}
                    </p>
                    <p className="text-muted-foreground">
                      {t(`procedures.intro.steps.${step}.text`)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
      <div className={manage ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {manage && (
          <Card>
            <CardHeader>
              <CardTitle>{t("procedures.upload.title")}</CardTitle>
              <CardDescription>
                {t("procedures.upload.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="procedure-name">
                      {t("common.name")}
                    </FieldLabel>
                    <Input
                      id="procedure-name"
                      name="name"
                      required
                      placeholder={t("procedures.upload.namePlaceholder")}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="procedure-description">
                      {t("common.description")}
                    </FieldLabel>
                    <Textarea
                      id="procedure-description"
                      name="description"
                      placeholder={t(
                        "procedures.upload.descriptionPlaceholder",
                      )}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="procedure-file">
                      {t("procedures.upload.file")}
                    </FieldLabel>
                    <Input
                      id="procedure-file"
                      name="file"
                      type="file"
                      required
                      accept=".pdf,.docx,.xlsx,.txt,.csv"
                    />
                  </Field>
                  <Field orientation="horizontal">
                    <Button disabled={upload.isPending}>
                      <Upload data-icon="inline-start" />
                      {upload.isPending
                        ? t("procedures.upload.pending")
                        : t("procedures.upload.submit")}
                    </Button>
                  </Field>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle>{t("procedures.search.title")}</CardTitle>
            <CardDescription>
              {t("procedures.search.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex gap-2">
              <Input
                aria-label={t("procedures.search.label")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("procedures.search.placeholder")}
              />
              <Button
                size="icon"
                aria-label={t("common.search")}
                disabled={!query.trim() || search.isPending}
                onClick={() => search.mutate()}
              >
                <Search />
              </Button>
            </div>
            {search.data && (
              <Alert>
                <FileSearch />
                <AlertTitle>{search.data.answer}</AlertTitle>
                <AlertDescription>
                  {search.data.citations.map((citation) => (
                    <blockquote
                      key={citation.chunk_id}
                      className="mt-2 rounded-lg bg-muted/60 p-3 text-sm italic"
                    >
                      {t("procedures.search.excerpt", {
                        excerpt: citation.excerpt,
                      })}
                      <span className="mt-1 block text-xs not-italic">
                        {citation.page
                          ? t("procedures.search.relevancePage", {
                              score: Math.round(citation.score * 100),
                              page: citation.page,
                            })
                          : t("procedures.search.relevance", {
                              score: Math.round(citation.score * 100),
                            })}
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
          <CardTitle>{t("procedures.list.title")}</CardTitle>
          <CardDescription>{t("procedures.list.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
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
                        {item.version
                          ? t("procedures.list.file", {
                              filename: item.filename,
                              version: item.version,
                            })
                          : item.filename}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge
                      variant={
                        isDocumentStatus(item.status)
                          ? documentStatus[item.status]
                          : "secondary"
                      }
                    >
                      {t(
                        `procedures.status.${isDocumentStatus(item.status) ? item.status : "received"}`,
                      )}
                    </Badge>
                    <Badge
                      variant={
                        item.security_status === "infected"
                          ? "destructive"
                          : "outline"
                      }
                      title={item.security_detail}
                    >
                      {t(
                        `procedures.security.${securityKey(item.security_status)}`,
                      )}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelected(item)}
                    >
                      {t("procedures.list.passages")}
                    </Button>
                    {manage && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          ["indexing", "queued"].includes(item.status) ||
                          reindex.isPending
                        }
                        onClick={() => reindex.mutate(item.id)}
                      >
                        <RefreshCw data-icon="inline-start" />
                        {t("procedures.list.reread")}
                      </Button>
                    )}
                    {can("procedures.delete") && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-destructive"
                        aria-label={t("procedures.list.removeLabel", {
                          name: item.name,
                        })}
                        onClick={() =>
                          confirm(t("procedures.list.removeConfirm")) &&
                          remove.mutate(item.id)
                        }
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </div>
              ))
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BookOpen />
                </EmptyMedia>
                <EmptyTitle>{t("procedures.list.emptyTitle")}</EmptyTitle>
                <EmptyDescription>
                  {t("procedures.list.emptyDescription")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("procedures.passages.title", { name: selected?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("procedures.passages.description")}
            </DialogDescription>
          </DialogHeader>
          {chunks.isPending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : (
            <div className="flex flex-col gap-3">
              {chunks.data?.chunks.map((chunk) => (
                <article key={chunk.id} className="rounded-xl border p-4">
                  <p className="font-medium">
                    {chunk.page
                      ? t("procedures.passages.itemPage", {
                          index: chunk.chunk_index + 1,
                          page: chunk.page,
                        })
                      : t("procedures.passages.item", {
                          index: chunk.chunk_index + 1,
                        })}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {chunk.content}
                  </p>
                </article>
              ))}
              {!chunks.data?.chunks.length && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("procedures.passages.empty")}
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
