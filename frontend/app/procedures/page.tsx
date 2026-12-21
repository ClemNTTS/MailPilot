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
const documentStatus: Record<
  string,
  { label: string; tone: "success" | "secondary" | "destructive" | "outline" }
> = {
  queued: { label: "En file d’attente", tone: "secondary" },
  indexing: { label: "Lecture en cours", tone: "secondary" },
  indexed: { label: "Prête à être citée", tone: "success" },
  superseded: { label: "Remplacée par une version récente", tone: "outline" },
  quarantined: { label: "Bloquée par l’antivirus", tone: "destructive" },
  failed: { label: "Lecture impossible", tone: "destructive" },
};

const usefulDocuments = [
  "la procédure de contrôle des coordonnées bancaires (RIB)",
  "les règles de validation des factures fournisseurs",
  "la liste des pièces exigées pour ouvrir un compte fournisseur",
  "les seuils d’approbation et les délégations de signature",
  "la conduite à tenir en cas de doute sur une fraude",
];

const steps = [
  {
    title: "Vous importez un document",
    text: "PDF, Word (.docx), Excel (.xlsx), texte (.txt) ou CSV, avec un nom parlant. MailPilot vérifie le type du fichier, puis le passe à l’antivirus s’il est activé.",
  },
  {
    title: "MailPilot le lit et le découpe en passages",
    text: "La lecture se fait en arrière-plan. Quand le document affiche « Prête à être citée », ses passages peuvent servir. Un document sans texte lisible affiche « Lecture impossible ».",
  },
  {
    title: "À chaque dossier analysé, il cherche les passages utiles",
    text: "Pour chaque point d’attention relevé par les contrôles (ou pour le dossier dans son ensemble s’il n’y en a aucun), MailPilot retient au plus deux passages. Vous les retrouvez dans l’onglet « Procédures » du dossier, avec le nom du document et sa version.",
  },
  {
    title: "Vous décidez, la règle sous les yeux",
    text: "Une procédure ne valide ni ne bloque un dossier : elle vous montre la règle à appliquer. Si aucun passage n’en parle, le dossier l’indique (« Aucune procédure ne le confirme ») plutôt que d’inventer une règle.",
  },
  {
    title: "Pour mettre une procédure à jour",
    text: "Importez le nouveau document avec exactement le même nom : il devient une nouvelle version, et l’ancienne n’est plus citée dès que la nouvelle est prête. « Relire » relance la lecture d’un document déjà importé.",
  },
];

export default function ProceduresPage() {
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
      setMessage(
        "Document reçu. MailPilot le lit en arrière-plan : il pourra être cité dès qu’il affichera « Prête à être citée ».",
      );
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
      setMessage("Relecture demandée : elle se fait en arrière-plan.");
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
        title="Procédures internes"
        description="Vos règles écrites, que MailPilot cite dans les dossiers pour vous aider à décider."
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
            <span>À quoi sert une procédure ?</span>
          </CardTitle>
          <CardDescription>
            Une procédure est un document de votre entreprise qui dit quoi faire
            dans une situation donnée. Importez-la ici : quand un dossier pose
            question, MailPilot affiche dans le dossier le passage qui en parle,
            avec le nom du document. Vous n’avez plus à le chercher.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="text-sm">
            <p className="font-medium">Exemples de documents utiles</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {usefulDocuments.map((item) => (
                <li key={item}>{item}</li>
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
              Comment ça marche
              <ChevronDown
                data-icon="inline-end"
                className={howOpen ? "rotate-180" : undefined}
              />
            </Button>
          </div>
          {howOpen && (
            <ol id="how-it-works" className="flex flex-col gap-3 text-sm">
              {steps.map((step, index) => (
                <li key={step.title} className="flex gap-3">
                  <Badge variant="secondary" className="mt-0.5 h-fit">
                    {index + 1}
                  </Badge>
                  <div>
                    <p className="font-medium">{step.title}</p>
                    <p className="text-muted-foreground">{step.text}</p>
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
              <CardTitle>Importer une procédure</CardTitle>
              <CardDescription>
                PDF, Word (.docx), Excel (.xlsx), texte (.txt) ou CSV. Le
                fichier est contrôlé avant d’être lu.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="procedure-name">Nom</FieldLabel>
                    <Input
                      id="procedure-name"
                      name="name"
                      required
                      placeholder="Ex. Contrôle des coordonnées bancaires"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="procedure-description">
                      Description
                    </FieldLabel>
                    <Textarea
                      id="procedure-description"
                      name="description"
                      placeholder="Dans quels cas cette procédure s’applique"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="procedure-file">Document</FieldLabel>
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
                      {upload.isPending ? "Import…" : "Importer la procédure"}
                    </Button>
                  </Field>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle>Tester une question</CardTitle>
            <CardDescription>
              Vérifiez qu’une procédure répond bien : MailPilot montre les
              passages qu’il retrouverait. S’il n’en trouve aucun, il répond «
              Source insuffisante ».
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex gap-2">
              <Input
                aria-label="Question à tester"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Quelle règle s’applique ?"
              />
              <Button
                size="icon"
                aria-label="Rechercher"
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
                      « {citation.excerpt} »
                      <span className="mt-1 block text-xs not-italic">
                        Pertinence {Math.round(citation.score * 100)} %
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
          <CardTitle>Vos procédures</CardTitle>
          <CardDescription>
            Consultez les passages retenus, relancez la lecture d’un document ou
            retirez-le : il ne sera plus cité.
          </CardDescription>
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
                        {item.filename}
                        {item.version ? ` · version ${item.version}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge
                      variant={documentStatus[item.status]?.tone ?? "secondary"}
                    >
                      {documentStatus[item.status]?.label ?? "Reçue"}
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
                      Voir les passages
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
                        Relire
                      </Button>
                    )}
                    {can("procedures.delete") && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-destructive"
                        aria-label={`Retirer la procédure ${item.name}`}
                        onClick={() =>
                          confirm(
                            "Retirer cette procédure ? Elle ne sera plus citée dans les dossiers.",
                          ) && remove.mutate(item.id)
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
                <EmptyTitle>Aucune procédure importée</EmptyTitle>
                <EmptyDescription>
                  Sans procédure, les dossiers n’affichent aucune règle interne.
                  Commencez par le document que votre équipe consulte le plus
                  souvent.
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
            <DialogTitle>Passages de « {selected?.name} »</DialogTitle>
            <DialogDescription>
              Ce sont les passages que MailPilot peut citer dans un dossier.
            </DialogDescription>
          </DialogHeader>
          {chunks.isPending ? (
            <Skeleton className="h-52 rounded-xl" />
          ) : (
            <div className="flex flex-col gap-3">
              {chunks.data?.chunks.map((chunk) => (
                <article key={chunk.id} className="rounded-xl border p-4">
                  <p className="font-medium">
                    Passage {chunk.chunk_index + 1}
                    {chunk.page ? ` · page ${chunk.page}` : ""}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {chunk.content}
                  </p>
                </article>
              ))}
              {!chunks.data?.chunks.length && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Aucun passage pour le moment : le document n’a pas encore été
                  lu.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
