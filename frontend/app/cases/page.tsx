"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, Filter, Save, Search, Trash2, X } from "lucide-react";
import { FormEvent, useMemo, useState } from "react";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Case = {
  id: string;
  external_reference: string;
  title: string;
  sender_email: string;
  status: string;
  completeness_score: number;
  risk_level: string;
  received_at: string;
};
type Page<T> = { items: T[]; page: number; page_size: number; total: number };
type Filters = {
  q: string;
  status: string;
  risk_level: string;
  completeness_min: string;
  completeness_max: string;
  sort_by: string;
  sort_direction: string;
};
type SavedView = {
  id: string;
  name: string;
  filters: Partial<Filters>;
  sort_by: string;
  sort_direction: string;
  is_shared: boolean;
};

const defaults: Filters = {
  q: "",
  status: "",
  risk_level: "",
  completeness_min: "",
  completeness_max: "",
  sort_by: "updated_at",
  sort_direction: "desc",
};
const statusLabels: Record<string, string> = {
  received: "Reçu",
  processing: "En traitement",
  incomplete: "Incomplet",
  complete: "Complet",
  human_review: "Revue humaine",
  blocked: "Bloqué",
  approved: "Approuvé",
  rejected: "Rejeté",
  completed: "Terminé",
  failed: "Échec",
  warning_sent: "Relance envoyée",
};
const riskLabels: Record<string, string> = {
  low: "Faible",
  medium: "Moyen",
  high: "Élevé",
};

export default function CasesPage() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<Filters>(defaults);
  const [applied, setApplied] = useState<Filters>(defaults);
  const [page, setPage] = useState(1);
  const [viewName, setViewName] = useState("");
  const [saveDialog, setSaveDialog] = useState(false);
  const [selectedView, setSelectedView] = useState("");
  const pageSize = 10;

  const queryString = useMemo(() => {
    const query = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
      sort_by: applied.sort_by,
      sort_direction: applied.sort_direction,
    });
    Object.entries(applied).forEach(([key, value]) => {
      if (value && key !== "sort_by" && key !== "sort_direction")
        query.set(key, value);
    });
    return query.toString();
  }, [applied, page]);
  const exportString = useMemo(() => {
    const query = new URLSearchParams({
      sort_by: applied.sort_by,
      sort_direction: applied.sort_direction,
    });
    Object.entries(applied).forEach(([key, value]) => {
      if (value && key !== "sort_by" && key !== "sort_direction")
        query.set(key, value);
    });
    return query.toString();
  }, [applied]);

  const cases = useQuery({
    queryKey: ["cases", queryString],
    queryFn: () => apiJson<Page<Case>>(`/api/v1/cases?${queryString}`),
  });
  const views = useQuery({
    queryKey: ["case-views"],
    queryFn: () => apiList<SavedView>("/api/v1/cases/views"),
  });
  const saveView = useMutation({
    mutationFn: () =>
      apiJson("/api/v1/cases/views", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: viewName,
          filters: applied,
          sort_by: applied.sort_by,
          sort_direction: applied.sort_direction,
        }),
      }),
    onSuccess: async () => {
      setSaveDialog(false);
      setViewName("");
      await queryClient.invalidateQueries({ queryKey: ["case-views"] });
    },
  });
  const removeView = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/cases/views/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setSelectedView("");
      await queryClient.invalidateQueries({ queryKey: ["case-views"] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setApplied(filters);
  }
  function reset() {
    setFilters(defaults);
    setApplied(defaults);
    setPage(1);
  }
  function applyView(id: string) {
    setSelectedView(id);
    const view = views.data?.find((item) => item.id === id);
    if (!view) return;
    const next = {
      ...defaults,
      ...view.filters,
      sort_by: view.sort_by,
      sort_direction: view.sort_direction,
    };
    setFilters(next);
    setApplied(next);
    setPage(1);
  }

  const result = cases.data;
  const pages = Math.max(1, Math.ceil((result?.total || 0) / pageSize));
  const activeFilters = Object.entries(applied).filter(
    ([key, value]) => value && !["sort_by", "sort_direction"].includes(key),
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Dossiers"
        title="Tous les dossiers"
        description={`${result?.total ?? 0} dossier${(result?.total ?? 0) > 1 ? "s" : ""} correspondant aux critères.`}
        actions={
          <>
            <Button variant="outline" onClick={() => setSaveDialog(true)}>
              <Save className="size-4" />
              Enregistrer la vue
            </Button>
            <Button
              onClick={() =>
                window.location.assign(
                  `/api/v1/integrations/export?format=csv&${exportString}`,
                )
              }
            >
              <Download className="size-4" />
              Exporter les données CSV
            </Button>
          </>
        }
      />

      {(cases.error || saveView.error || removeView.error) && (
        <Alert variant="destructive">
          <AlertDescription>
            {cases.error?.message ||
              saveView.error?.message ||
              removeView.error?.message}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Filter className="size-4" />
                Recherche et filtres
              </CardTitle>
              <CardDescription>
                {activeFilters
                  ? `${activeFilters} filtre(s) actif(s)`
                  : "Affinez les dossiers affichés."}
              </CardDescription>
            </div>
            {activeFilters > 0 && (
              <Button variant="ghost" size="sm" onClick={reset}>
                <X />
                Tout effacer
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={submit}
            className="grid gap-4 md:grid-cols-2 xl:grid-cols-4"
          >
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="case-search">Recherche</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="case-search"
                  aria-label="Recherche"
                  className="pl-9"
                  value={filters.q}
                  onChange={(event) =>
                    setFilters({ ...filters, q: event.target.value })
                  }
                  placeholder="Référence, expéditeur ou valeur extraite"
                />
              </div>
            </div>
            <SelectField
              label="Statut"
              value={filters.status}
              onChange={(value) => setFilters({ ...filters, status: value })}
            >
              <option value="">Tous</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Risque"
              value={filters.risk_level}
              onChange={(value) =>
                setFilters({ ...filters, risk_level: value })
              }
            >
              <option value="">Tous</option>
              {Object.entries(riskLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
            <div className="space-y-2">
              <Label>Complétude min.</Label>
              <Input
                type="number"
                min="0"
                max="100"
                value={filters.completeness_min}
                onChange={(event) =>
                  setFilters({
                    ...filters,
                    completeness_min: event.target.value,
                  })
                }
              />
            </div>
            <div className="space-y-2">
              <Label>Complétude max.</Label>
              <Input
                type="number"
                min="0"
                max="100"
                value={filters.completeness_max}
                onChange={(event) =>
                  setFilters({
                    ...filters,
                    completeness_max: event.target.value,
                  })
                }
              />
            </div>
            <SelectField
              label="Trier par"
              value={filters.sort_by}
              onChange={(value) => setFilters({ ...filters, sort_by: value })}
            >
              <option value="updated_at">Dernière activité</option>
              <option value="received_at">Date de réception</option>
              <option value="external_reference">Référence</option>
              <option value="completeness_score">Complétude</option>
              <option value="risk_level">Risque</option>
              <option value="status">Statut</option>
            </SelectField>
            <div className="flex items-end gap-2">
              <NativeSelect
                aria-label="Ordre"
                value={filters.sort_direction}
                onChange={(event) =>
                  setFilters({ ...filters, sort_direction: event.target.value })
                }
              >
                <option value="desc">Décroissant</option>
                <option value="asc">Croissant</option>
              </NativeSelect>
              <Button type="submit">Appliquer</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {views.data?.length ? (
        <Card>
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">Vues sauvegardées</p>
              <p className="text-xs text-muted-foreground">
                Retrouvez instantanément vos filtres fréquents.
              </p>
            </div>
            <div className="flex gap-2">
              <NativeSelect
                aria-label="Vue sauvegardée"
                value={selectedView}
                onChange={(event) => applyView(event.target.value)}
              >
                <option value="">Choisir une vue…</option>
                {views.data.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                    {view.is_shared ? " · partagée" : ""}
                  </option>
                ))}
              </NativeSelect>
              <Button
                variant="outline"
                size="icon"
                disabled={!selectedView || removeView.isPending}
                onClick={() => selectedView && removeView.mutate(selectedView)}
              >
                <Trash2 />
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="pt-6">
          {cases.isPending ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((item) => (
                <Skeleton key={item} className="h-16 rounded-xl" />
              ))}
            </div>
          ) : result?.items.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Référence</TableHead>
                    <TableHead>Dossier</TableHead>
                    <TableHead>Expéditeur</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead>Complétude</TableHead>
                    <TableHead>Risque</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Link
                          className="font-semibold text-primary hover:underline"
                          href={`/cases/${item.id}`}
                        >
                          {item.external_reference}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <p className="truncate font-medium">{item.title}</p>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {item.sender_email}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.status === "failed" ||
                            item.status === "blocked"
                              ? "destructive"
                              : item.status === "completed" ||
                                  item.status === "approved"
                                ? "success"
                                : "secondary"
                          }
                        >
                          {statusLabels[item.status] || item.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex min-w-28 items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{
                                width: `${Math.max(0, Math.min(item.completeness_score, 100))}%`,
                              }}
                            />
                          </div>
                          <span className="text-xs">
                            {Math.round(item.completeness_score)}%
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.risk_level === "high"
                              ? "destructive"
                              : item.risk_level === "medium"
                                ? "warning"
                                : "success"
                          }
                        >
                          {riskLabels[item.risk_level] || item.risk_level}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/cases/${item.id}`}>
                            <Eye />
                            Ouvrir
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="py-14 text-center">
              <Search className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-3 font-medium">Aucun dossier trouvé</p>
              <p className="text-sm text-muted-foreground">
                Essayez de modifier ou de réinitialiser les filtres.
              </p>
            </div>
          )}
          <div className="mt-5 flex items-center justify-between border-t pt-4">
            <p className="text-sm text-muted-foreground">
              Page {result?.page || page} sur {pages} · {result?.total || 0}{" "}
              résultat(s)
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
              >
                Précédent
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => setPage((current) => current + 1)}
              >
                Suivant
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={saveDialog} onOpenChange={setSaveDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Enregistrer cette vue</DialogTitle>
            <DialogDescription>
              Les filtres et le tri actuels seront disponibles depuis cette
              page.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="view-name">Nom de la vue</Label>
            <Input
              id="view-name"
              autoFocus
              value={viewName}
              onChange={(event) => setViewName(event.target.value)}
              placeholder="Ex. Dossiers à risque élevé"
            />
          </div>
          <DialogFooter>
            <Button
              disabled={viewName.trim().length < 2 || saveView.isPending}
              onClick={() => saveView.mutate()}
            >
              <Save />
              Enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <NativeSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </NativeSelect>
    </div>
  );
}
