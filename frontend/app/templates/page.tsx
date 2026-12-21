"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  FileSpreadsheet,
  FileText,
  Presentation,
  Upload,
} from "lucide-react";
import { FormEvent } from "react";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

type Template = {
  id: string;
  name: string;
  file_type: string;
  detected_variables: string[];
  version: number;
  status: string;
  security_status: string;
};
const icons = { docx: FileText, pptx: Presentation, xlsx: FileSpreadsheet };

export default function TemplatesPage() {
  const router = useRouter();
  const manage = useCan()("templates.manage");
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => apiList<Template>("/api/v1/templates"),
  });
  const upload = useMutation({
    mutationFn: (data: FormData) =>
      apiJson<Template>("/api/v1/templates", { method: "POST", body: data }),
    onSuccess: (item) => router.push(`/templates/${item.id}`),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    upload.mutate(new FormData(event.currentTarget));
  }
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Documents"
        title="Templates Office"
        description={
          manage
            ? "Importez, mappez, testez et publiez vos modèles DOCX, PPTX et XLSX."
            : "Les modèles DOCX, PPTX et XLSX utilisés pour produire les documents."
        }
      />
      {upload.error && (
        <Alert variant="destructive">
          <AlertDescription>{upload.error.message}</AlertDescription>
        </Alert>
      )}
      {manage && (
        <Card>
          <CardHeader>
            <CardTitle>Importer un nouveau template</CardTitle>
            <CardDescription>
              Seules les variables simples sont acceptées. Les blocs if et each
              sont refusés explicitement.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Nom</Label>
                <Input
                  name="name"
                  required
                  placeholder="Ex. Fiche fournisseur"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Description</Label>
                <Textarea
                  name="description"
                  placeholder="Usage attendu et contexte de génération"
                />
              </div>
              <div className="space-y-2">
                <Label>Fichier Office</Label>
                <Input
                  name="file"
                  type="file"
                  accept=".docx,.pptx,.xlsx"
                  required
                />
              </div>
              <Button className="sm:col-span-2" disabled={upload.isPending}>
                <Upload />
                {upload.isPending ? "Analyse…" : "Analyser"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {templates.isPending ? (
          [0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-56 rounded-2xl" />
          ))
        ) : templates.data?.length ? (
          templates.data.map((item) => {
            const Icon =
              icons[item.file_type as keyof typeof icons] || FileText;
            return (
              <Card
                key={item.id}
                className="group transition-all hover:-translate-y-0.5 hover:shadow-lg"
              >
                <CardHeader>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Icon className="size-5" />
                    </div>
                    <div className="flex flex-wrap justify-end gap-1">
                      <Badge
                        variant={
                          item.status === "published" ? "success" : "secondary"
                        }
                      >
                        v{item.version} ·{" "}
                        {item.status === "published"
                          ? "Publié"
                          : item.status === "quarantined"
                            ? "Quarantaine"
                            : "Brouillon"}
                      </Badge>
                      <Badge
                        variant={
                          item.security_status === "infected"
                            ? "destructive"
                            : "outline"
                        }
                      >
                        {item.security_status === "clean"
                          ? "Fichier sûr"
                          : item.security_status === "not_enabled"
                            ? "Antivirus désactivé"
                            : item.security_status === "infected"
                              ? "Infecté"
                              : "Analyse antivirus"}
                      </Badge>
                    </div>
                  </div>
                  <CardTitle>{item.name}</CardTitle>
                  <CardDescription>
                    {item.file_type.toUpperCase()} ·{" "}
                    {item.detected_variables.length} variable(s)
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="mb-4 flex min-h-8 flex-wrap gap-1">
                    {item.detected_variables.slice(0, 4).map((variable) => (
                      <Badge
                        key={variable}
                        variant="outline"
                      >{`{{${variable}}}`}</Badge>
                    ))}
                    {item.detected_variables.length > 4 && (
                      <Badge variant="secondary">
                        +{item.detected_variables.length - 4}
                      </Badge>
                    )}
                  </div>
                  <Button
                    asChild
                    variant="outline"
                    className="w-full justify-between"
                  >
                    <Link href={`/templates/${item.id}`}>
                      {manage ? "Configurer" : "Consulter"}
                      <ArrowRight className="transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })
        ) : (
          <Card className="border-dashed md:col-span-2 xl:col-span-3">
            <CardContent className="py-14 text-center">
              <FileText className="mx-auto size-9 text-muted-foreground" />
              <p className="mt-3 font-medium">Aucun template importé</p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
