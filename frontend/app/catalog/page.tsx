"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  CopyPlus,
  Download,
  FileText,
  LibraryBig,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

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

type CatalogField = {
  key: string;
  label: string;
  field_type: string;
  required: boolean;
  allowed_document_types: string[];
};
type Preset = {
  key: string;
  version: number;
  name: string;
  summary: string;
  fields: CatalogField[];
  expected_documents: string[];
  coherence_rules: string[];
  thresholds: { automatic: number; human_review: number };
  procedure: string;
  demo: string[];
  template?: { name: string; title: string; lines: string[] };
  installed: boolean;
  installed_case_type_id?: string;
  installed_catalog_version?: number;
  update_available: boolean;
};
const FIELD_TYPE_LABELS: Record<string, string> = {
  text: "Texte",
  long_text: "Texte long",
  integer: "Nombre entier",
  decimal: "Montant ou nombre",
  date: "Date",
  datetime: "Date et heure",
  email: "E-mail",
  phone: "Téléphone",
  iban: "IBAN (clé vérifiée)",
  address: "Adresse",
  registration_number: "SIREN, SIRET ou TVA (clé vérifiée)",
};

type InstalledType = {
  id: string;
  name: string;
  version: number;
  status: string;
};

export default function CatalogPage() {
  const queryClient = useQueryClient();
  const manage = useCan()("case_types.manage");
  const [selected, setSelected] = useState<Preset>();
  const [installed, setInstalled] = useState<InstalledType>();
  const catalog = useQuery({
    queryKey: ["case-type-catalog"],
    queryFn: () => apiList<Preset>("/api/v1/case-type-catalog"),
  });
  const install = useMutation({
    mutationFn: (key: string) =>
      apiJson<InstalledType>(`/api/v1/case-type-catalog/${key}/install`, {
        method: "POST",
      }),
    onSuccess: async (item) => {
      setInstalled(item);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["case-type-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["case-types"] }),
      ]);
    },
  });
  const update = useMutation({
    mutationFn: (key: string) =>
      apiJson<InstalledType>(`/api/v1/case-type-catalog/${key}/update`, {
        method: "POST",
      }),
    onSuccess: async (item) => {
      setInstalled(item);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["case-type-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["case-types"] }),
      ]);
    },
  });
  const pendingKey = install.variables || update.variables;

  return (
    <main>
      <PageHeader
        eyebrow="Configuration guidée"
        title="Catalogue de types de dossiers"
        description={
          manage
            ? "Installez un parcours métier complet en brouillon, puis adaptez-le à votre organisation avant de le publier."
            : "Les parcours métier prêts à l’emploi. Leur installation revient à une personne qui gère les types de dossier."
        }
      />

      <Alert className="mb-6 border-primary/30 bg-primary/10">
        <ShieldCheck className="h-4 w-4 text-primary" />
        <AlertTitle>Installation sans écrasement</AlertTitle>
        <AlertDescription>
          Chaque installation crée un type de dossier en brouillon. Quand un
          modèle du catalogue est amélioré, « Mise à jour disponible » vous
          propose d’en créer une nouvelle version en brouillon : vos dossiers et
          vos versions publiées restent inchangés.
        </AlertDescription>
      </Alert>

      {catalog.isLoading && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-72 animate-pulse rounded-2xl border bg-muted/40"
            />
          ))}
        </div>
      )}
      {catalog.error && (
        <Alert variant="destructive">
          <AlertTitle>Catalogue indisponible</AlertTitle>
          <AlertDescription>{catalog.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {catalog.data?.map((preset) => (
          <Card key={preset.key} className="flex min-w-0 flex-col">
            <CardHeader>
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <LibraryBig className="size-5" />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  {preset.installed && (
                    <Badge className="bg-success/10 text-success hover:bg-success/10">
                      Installé
                    </Badge>
                  )}
                  {preset.update_available && (
                    <Badge
                      className="bg-warning/10 text-warning hover:bg-warning/10"
                      title="Ce modèle a été amélioré depuis votre installation."
                    >
                      Mise à jour disponible
                    </Badge>
                  )}
                </div>
              </div>
              <CardTitle>{preset.name}</CardTitle>
              <CardDescription>{preset.summary}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col">
              <div className="mb-5 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-muted/60 p-2">
                  <strong className="block text-lg">
                    {preset.fields.length}
                  </strong>
                  <span className="text-[11px] text-muted-foreground">
                    champs
                  </span>
                </div>
                <div className="rounded-lg bg-muted/60 p-2">
                  <strong className="block text-lg">
                    {preset.expected_documents.length}
                  </strong>
                  <span className="text-[11px] text-muted-foreground">
                    documents
                  </span>
                </div>
                <div className="rounded-lg bg-muted/60 p-2">
                  <strong className="block text-lg">
                    {preset.demo.length}
                  </strong>
                  <span className="text-[11px] text-muted-foreground">
                    cas types
                  </span>
                </div>
              </div>
              <ul className="mb-5 space-y-2 text-sm text-muted-foreground">
                <li className="flex gap-2">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  Procédure et points de contrôle inclus
                </li>
                <li className="flex gap-2">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  Réponses types et modèle Word fournis
                </li>
              </ul>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setSelected(preset)}>
                  Aperçu
                </Button>
                {!preset.installed ? (
                  manage && (
                    <Button
                      disabled={install.isPending}
                      onClick={() => install.mutate(preset.key)}
                    >
                      <Download className="size-4" />
                      {pendingKey === preset.key
                        ? "Installation…"
                        : "Installer"}
                    </Button>
                  )
                ) : (
                  <>
                    <Button asChild>
                      <Link
                        href={`/case-types/${preset.installed_case_type_id}`}
                      >
                        {manage ? "Modifier" : "Consulter"}
                        <ArrowRight className="size-4" />
                      </Link>
                    </Button>
                    {manage && preset.update_available && (
                      <Button
                        aria-label={`Créer une mise à jour de ${preset.name}`}
                        disabled={update.isPending}
                        variant="outline"
                        onClick={() => update.mutate(preset.key)}
                      >
                        <RefreshCw className="size-4" />
                        {pendingKey === preset.key && update.isPending
                          ? "Mise à jour…"
                          : "Mettre à jour"}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {catalog.data?.length === 0 && (
        <Card>
          <CardContent className="grid min-h-56 place-items-center text-center">
            <div>
              <LibraryBig className="mx-auto mb-3 size-9 text-muted-foreground" />
              <p className="font-semibold">
                Aucune préconfiguration disponible
              </p>
              <p className="text-sm text-muted-foreground">
                Le catalogue sera proposé dès qu’il sera chargé.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(undefined)}
      >
        <DialogContent className="sm:max-w-3xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{selected.name}</DialogTitle>
                <DialogDescription>{selected.summary}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-5 lg:grid-cols-2">
                <section>
                  <h3 className="mb-3 flex items-center gap-2 font-semibold">
                    <Sparkles className="size-4 text-primary" />
                    Champs et validations
                  </h3>
                  <div className="space-y-2">
                    {selected.fields.map((field) => (
                      <div key={field.key} className="rounded-xl border p-3">
                        <div className="flex flex-wrap justify-between gap-2">
                          <strong className="text-sm">{field.label}</strong>
                          <Badge variant="outline">
                            {FIELD_TYPE_LABELS[field.field_type] ??
                              field.field_type}{" "}
                            · {field.required ? "obligatoire" : "optionnel"}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="space-y-5">
                  <div>
                    <h3 className="mb-2 font-semibold">Documents attendus</h3>
                    <div className="flex flex-wrap gap-2">
                      {selected.expected_documents.map((document) => (
                        <Badge key={document} variant="secondary">
                          <FileText className="mr-1 size-3" />
                          {document}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 className="mb-2 font-semibold">
                      Points de contrôle de la procédure
                    </h3>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {selected.coherence_rules.map((rule) => (
                        <li key={rule} className="flex gap-2">
                          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                          {rule}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="mb-2 font-semibold">Cas typiques</h3>
                    <ul className="list-inside list-disc text-sm text-muted-foreground">
                      {selected.demo.map((scenario) => (
                        <li key={scenario}>{scenario}</li>
                      ))}
                    </ul>
                  </div>
                  <Alert>
                    <CopyPlus className="size-4" />
                    <AlertTitle>{selected.template?.name}</AlertTitle>
                    <AlertDescription>
                      Ce modèle de document et la procédure type sont installés
                      en brouillon avec le type de dossier.
                    </AlertDescription>
                  </Alert>
                </section>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  aria-label="Fermer l’aperçu"
                  variant="outline"
                  onClick={() => setSelected(undefined)}
                >
                  Fermer
                </Button>
                {manage && !selected.installed && (
                  <Button
                    disabled={install.isPending}
                    onClick={() => install.mutate(selected.key)}
                  >
                    <Download className="size-4" />
                    Installer en brouillon
                  </Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(installed)}
        onOpenChange={(open) => !open && setInstalled(undefined)}
      >
        <DialogContent>
          {installed && (
            <>
              <DialogHeader>
                <DialogTitle>Le brouillon est prêt</DialogTitle>
                <DialogDescription>
                  {installed.name} v{installed.version} a été créé sans modifier
                  vos configurations existantes.
                </DialogDescription>
              </DialogHeader>
              <Alert className="border-success/30 bg-success/10">
                <CheckCircle2 className="size-4 text-success" />
                <AlertTitle>Installation réussie</AlertTitle>
                <AlertDescription>
                  Vérifiez les champs, les règles et les réponses avant
                  publication.
                </AlertDescription>
              </Alert>
              <Button asChild>
                <Link href={`/case-types/${installed.id}`}>
                  Ouvrir le brouillon
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
