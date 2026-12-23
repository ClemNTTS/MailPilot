"use client";

import { FileSearch, Search } from "lucide-react";
import { useTranslations } from "use-intl";

import type { Citation } from "@/components/procedures/procedure-model";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export function ProcedureSearchCard({
  query,
  setQuery,
  search,
}: {
  query: string;
  setQuery: (query: string) => void;
  search: {
    data?: { answer: string; citations: Citation[] };
    isPending: boolean;
    mutate: () => void;
  };
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("procedures.search.title")}</CardTitle>
        <CardDescription>{t("procedures.search.description")}</CardDescription>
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
  );
}
