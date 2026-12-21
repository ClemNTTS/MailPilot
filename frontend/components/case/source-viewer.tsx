"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, Mail, SearchX } from "lucide-react";
import { useEffect, useRef } from "react";

import { apiJson } from "@/app/api";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { containsExcerpt, highlightExcerpt } from "@/lib/highlight";

import type { CaseAttachment, CaseEmail, CaseValue } from "./types";

type AttachmentText = { id: string; filename: string; pages: string[] };

function Highlighted({ text, excerpt }: { text: string; excerpt?: string }) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [text, excerpt]);
  return (
    <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap break-words">
      {highlightExcerpt(text, excerpt).map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            ref={mark}
            className="rounded-sm bg-warning/25 px-0.5 text-foreground ring-1 ring-warning/50"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </pre>
  );
}

export function SourceViewer({
  emails,
  attachments,
  sourceId,
  onSourceChange,
  field,
  canDownload = true,
}: {
  emails: CaseEmail[];
  attachments: CaseAttachment[];
  /** False hides « Ouvrir l’original », which downloads the file. */
  canDownload?: boolean;
  sourceId?: string;
  onSourceChange: (id: string) => void;
  field?: CaseValue;
}) {
  const readable = attachments.filter((item) => item.status !== "quarantined");
  const email = emails.find((item) => item.id === sourceId);
  const attachment = readable.find((item) => item.id === sourceId);
  const text = useQuery({
    queryKey: ["attachment-text", attachment?.id],
    queryFn: () =>
      apiJson<AttachmentText>(`/api/v1/attachments/${attachment?.id}/text`),
    enabled: Boolean(attachment),
    staleTime: Infinity,
  });

  // The excerpt only belongs to the source the value was read from.
  const value = field?.value;
  const fromThisSource =
    Boolean(value) &&
    (value?.source_attachment_id
      ? value.source_attachment_id === sourceId
      : value?.source_email_id === sourceId);
  const excerpt = fromThisSource
    ? (value?.source_excerpt ?? undefined)
    : undefined;

  const pages = attachment ? (text.data?.pages ?? []) : [];
  const hasText = pages.some((page) => page.trim().length > 0);
  // Mark one page only: the recorded one if it matches, else the first match.
  const recorded = (value?.source_page ?? 0) - 1;
  const markedPage =
    excerpt && containsExcerpt(pages[recorded] ?? "", excerpt)
      ? recorded
      : pages.findIndex((page) => containsExcerpt(page, excerpt));
  const located = email
    ? containsExcerpt(email.body_text, excerpt)
    : markedPage >= 0;

  if (!emails.length && !readable.length)
    return (
      <Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Mail />
            </EmptyMedia>
            <EmptyTitle>Aucune source</EmptyTitle>
            <EmptyDescription>
              Ce dossier ne contient ni e-mail ni pièce jointe lisible.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Card>
    );

  return (
    <Card className="lg:sticky lg:top-18 lg:max-h-[calc(100dvh-5.5rem)]">
      <CardHeader>
        <CardTitle>Source</CardTitle>
        <CardDescription>
          {field
            ? `Preuve du champ « ${field.label} »`
            : "Sélectionnez un champ pour localiser sa preuve."}
        </CardDescription>
        {attachment && canDownload && (
          <CardAction>
            <Button asChild variant="ghost" size="sm">
              <a
                href={attachment.download_url}
                target="_blank"
                rel="noreferrer"
              >
                Ouvrir l’original
                <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-col gap-3">
        <Select value={sourceId ?? ""} onValueChange={onSourceChange}>
          <SelectTrigger aria-label="Source affichée" className="w-full">
            <SelectValue placeholder="Choisir une source" />
          </SelectTrigger>
          <SelectContent>
            {emails.length > 0 && (
              <SelectGroup>
                <SelectLabel>E-mails</SelectLabel>
                {emails.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    <Mail />
                    {item.direction === "inbound" ? "Reçu" : "Envoyé"} ·{" "}
                    {item.subject}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {readable.length > 0 && (
              <SelectGroup>
                <SelectLabel>Pièces jointes</SelectLabel>
                {readable.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    <FileText />
                    {item.filename}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>

        {excerpt && !located && !text.isPending && (
          <Alert>
            <SearchX />
            <AlertTitle>Extrait non localisé dans cette source</AlertTitle>
            <AlertDescription>« {excerpt} »</AlertDescription>
          </Alert>
        )}

        <div
          className="min-h-48 overflow-y-auto rounded-lg border bg-muted/30 p-4"
          tabIndex={0}
          aria-label="Contenu de la source"
        >
          {email && (
            <>
              <p className="text-sm font-medium">{email.subject}</p>
              <p className="mb-3 text-xs text-muted-foreground">
                De {email.sender} ·{" "}
                {new Date(email.received_at).toLocaleString("fr-FR")}
              </p>
              <Highlighted text={email.body_text} excerpt={excerpt} />
            </>
          )}
          {attachment && text.isPending && <Skeleton className="h-40 w-full" />}
          {attachment && text.isError && (
            <p className="text-sm text-destructive">{text.error.message}</p>
          )}
          {attachment && text.isSuccess && !hasText && (
            <p className="text-sm text-muted-foreground">
              Aucun texte n’a pu être lu dans ce document. Ouvrez l’original
              pour le consulter.
            </p>
          )}
          {attachment &&
            hasText &&
            pages.map((page, index) => (
              <section key={index} className="mb-4 last:mb-0">
                {pages.length > 1 && (
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    Page {index + 1}
                  </p>
                )}
                <Highlighted
                  text={page}
                  excerpt={index === markedPage ? excerpt : undefined}
                />
              </section>
            ))}
          {!email && !attachment && (
            <p className="text-sm text-muted-foreground">
              Choisissez une source à afficher.
            </p>
          )}
        </div>
        {attachment && (
          <p className="text-xs text-muted-foreground">
            Texte lu par le pipeline. Le fichier d’origine n’est jamais affiché
            dans l’application.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
