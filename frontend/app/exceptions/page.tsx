"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Filter,
  History,
  Link2,
  Lock,
  MessageSquareText,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Unlock,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { riskLabel } from "@/lib/case-labels";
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
import { NativeSelect } from "@/components/ui/select-native";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type User = {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
};
type ExceptionComment = {
  id: string;
  user_id: string;
  comment: string;
  created_at: string;
};
type ExceptionItem = {
  id: string;
  case_id?: string;
  case_reference?: string;
  case_title?: string;
  exception_type: string;
  cause: string;
  risk_level: string;
  evidence: Record<string, unknown>;
  recommended_actions: string[];
  pipeline_step?: string;
  status: string;
  priority: string;
  assigned_to?: string;
  locked_by?: string;
  locked_at?: string;
  sla_due_at?: string;
  resolution?: string;
  comments: ExceptionComment[];
  history: Array<{
    id: string;
    event_type: string;
    message: string;
    created_at: string;
    user_id?: string;
  }>;
  created_at: string;
};
type SavedView = {
  id: string;
  name: string;
  filters: Record<string, string>;
  sort_by: string;
  sort_direction: string;
};

const typeLabels: Record<string, string> = {
  low_confidence: "Faible confiance",
  missing_document: "Document absent",
  unreadable_document: "Document illisible",
  source_inconsistency: "Incohérence entre sources",
  iban_changed: "IBAN nouveau ou modifié",
  holder_mismatch: "Titulaire incohérent",
  potential_duplicate: "Doublon potentiel",
  prompt_injection: "Instruction malveillante",
  pipeline_error: "Pipeline en erreur",
  sync_error: "Synchronisation en erreur",
  credential_expiring: "Secret de connexion bientôt expiré",
  automatic_reply_blocked: "Réponse automatique bloquée",
  sla_breach: "Dépassement de SLA",
};
const priorityLabels: Record<string, string> = {
  low: "Basse",
  normal: "Normale",
  high: "Haute",
  urgent: "Urgente",
};
const priorityClasses: Record<string, string> = {
  low: "bg-muted text-foreground",
  normal: "bg-primary/10 text-primary",
  high: "bg-warning/10 text-warning",
  urgent: "bg-destructive/10 text-destructive",
};

export default function ExceptionsPage() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [priority, setPriority] = useState("");
  const [risk, setRisk] = useState("");
  const [assignee, setAssignee] = useState("");
  const [sortBy, setSortBy] = useState("priority");
  const [selected, setSelected] = useState<ExceptionItem>();
  const [checked, setChecked] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [resolution, setResolution] = useState("");
  const [viewName, setViewName] = useState("");
  const params = new URLSearchParams({
    q: query,
    status,
    exception_type: type,
    priority,
    risk_level: risk,
    assigned_to: assignee,
    sort_by: sortBy,
    page_size: "100",
  });
  const exceptions = useQuery({
    queryKey: ["exceptions", params.toString()],
    queryFn: () => apiList<ExceptionItem>(`/api/v1/exceptions?${params}`),
    refetchInterval: 30_000,
  });
  const users = useQuery({
    queryKey: ["users", "exceptions"],
    queryFn: () => apiList<User>("/api/v1/users?page_size=100"),
  });
  const views = useQuery({
    queryKey: ["exception-views"],
    queryFn: () => apiList<SavedView>("/api/v1/exceptions/views"),
  });
  const refresh = useMutation({
    mutationFn: () =>
      apiJson<{ created: number }>("/api/v1/exceptions/refresh", {
        method: "POST",
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });
  const mutateItem = useMutation({
    mutationFn: ({
      id,
      action,
      method = "POST",
      body,
    }: {
      id: string;
      action: string;
      method?: "POST" | "PATCH";
      body?: object;
    }) =>
      apiJson<ExceptionItem>(`/api/v1/exceptions/${id}/${action}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      }),
    onSuccess: async (item) => {
      setSelected(item);
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });
  const addComment = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/exceptions/${id}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ comment }),
      }),
    onSuccess: async () => {
      setComment("");
      if (selected) {
        const item = await apiJson<ExceptionItem>(
          `/api/v1/exceptions/${selected.id}`,
        );
        setSelected(item);
      }
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });
  const bulk = useMutation({
    mutationFn: (body: object) =>
      apiJson<{ updated: number }>("/api/v1/exceptions/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: async () => {
      setChecked([]);
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });
  const saveView = useMutation({
    mutationFn: () =>
      apiJson("/api/v1/exceptions/views", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: viewName,
          filters: {
            q: query,
            status,
            exception_type: type,
            priority,
            risk_level: risk,
          },
          sort_by: sortBy,
          sort_direction: "desc",
          is_shared: false,
        }),
      }),
    onSuccess: async () => {
      setViewName("");
      await queryClient.invalidateQueries({ queryKey: ["exception-views"] });
    },
  });

  const stats = useMemo(() => {
    const items = exceptions.data || [];
    return {
      total: items.length,
      urgent: items.filter((item) => item.priority === "urgent").length,
      unassigned: items.filter((item) => !item.assigned_to).length,
      sla: items.filter((item) => item.exception_type === "sla_breach").length,
    };
  }, [exceptions.data]);
  const statCards = [
    { label: "Ouvertes", value: stats.total, icon: ShieldAlert },
    { label: "Urgentes", value: stats.urgent, icon: AlertTriangle },
    { label: "Non assignées", value: stats.unassigned, icon: UserRound },
    { label: "SLA dépassé", value: stats.sla, icon: Clock3 },
  ];

  function applyView(view: SavedView) {
    setQuery(view.filters.q || "");
    setStatus(view.filters.status || "");
    setType(view.filters.exception_type || "");
    setPriority(view.filters.priority || "");
    setRisk(view.filters.risk_level || "");
    setSortBy(view.sort_by || "priority");
  }

  function toggle(id: string) {
    setChecked((items) =>
      items.includes(id) ? items.filter((item) => item !== id) : [...items, id],
    );
  }

  return (
    <main>
      <PageHeader
        eyebrow="Cockpit opérationnel"
        title="Incidents à traiter"
        description="Ce qui n’a pas fonctionné et que personne ne suit encore : pièce illisible, réponse non remise, boîte en erreur, panne, délai dépassé, tentative de manipulation. Les dossiers qui attendent votre décision sont dans « À valider », pas ici."
        actions={
          <Button
            variant="outline"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw className={refresh.isPending ? "animate-spin" : ""} />
            Actualiser les détections
          </Button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map(({ label, value, icon: Icon }) => (
          <Card key={label}>
            <CardContent className="flex items-center justify-between p-5">
              <div>
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-bold">{value}</p>
              </div>
              <Icon className="size-6 text-primary" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mb-6">
        <CardContent className="space-y-4 p-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
            <div className="relative xl:col-span-2">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Rechercher une exception"
                className="pl-9"
                placeholder="Cause, dossier, référence…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <NativeSelect
              aria-label="Statut des exceptions"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="open">Ouvertes</option>
              <option value="resolved">Résolues</option>
              <option value="">Tous les statuts</option>
            </NativeSelect>
            <NativeSelect
              aria-label="Type d’exception"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              <option value="">Tous les types</option>
              {Object.entries(typeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Priorité"
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            >
              <option value="">Toutes priorités</option>
              {Object.entries(priorityLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Risque"
              value={risk}
              onChange={(event) => setRisk(event.target.value)}
            >
              <option value="">Tous risques</option>
              <option value="low">Faible</option>
              <option value="medium">Moyen</option>
              <option value="high">Élevé</option>
            </NativeSelect>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="size-4 text-muted-foreground" />
            <NativeSelect
              aria-label="Assignation"
              className="min-w-48"
              value={assignee}
              onChange={(event) => setAssignee(event.target.value)}
            >
              <option value="">Toutes assignations</option>
              <option value="unassigned">Non assignées</option>
              {users.data
                ?.filter((item) => item.is_active)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.full_name}
                  </option>
                ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Trier les exceptions"
              className="min-w-40"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value)}
            >
              <option value="priority">Trier par priorité</option>
              <option value="created_at">Trier par date</option>
              <option value="sla_due_at">Trier par SLA</option>
            </NativeSelect>
            {views.data?.map((view) => (
              <Button
                key={view.id}
                size="sm"
                variant="ghost"
                onClick={() => applyView(view)}
              >
                {view.name}
              </Button>
            ))}
            <div className="ml-auto flex max-w-full gap-2">
              <Input
                aria-label="Nom de la vue"
                className="w-40"
                placeholder="Nom de la vue"
                value={viewName}
                onChange={(event) => setViewName(event.target.value)}
              />
              <Button
                aria-label="Enregistrer la vue"
                disabled={viewName.trim().length < 2 || saveView.isPending}
                size="icon"
                variant="outline"
                onClick={() => saveView.mutate()}
              >
                <Save className="size-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {checked.length > 0 && (
        <Alert className="mb-4 border-primary/30 bg-primary/10">
          <CheckCircle2 className="size-4" />
          <AlertTitle>{checked.length} exception(s) sélectionnée(s)</AlertTitle>
          <AlertDescription className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                bulk.mutate({
                  ids: checked,
                  action: "assign",
                  user_id: users.data?.[0]?.id,
                })
              }
            >
              Assigner
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                bulk.mutate({
                  ids: checked,
                  action: "priority",
                  priority: "high",
                })
              }
            >
              Priorité haute
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {exceptions.error && (
        <Alert variant="destructive">
          <AlertTitle>Chargement impossible</AlertTitle>
          <AlertDescription>{exceptions.error.message}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-3">
        {exceptions.data?.map((item) => (
          <Card key={item.id}>
            <CardContent className="grid gap-4 p-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center">
              <input
                aria-label={`Sélectionner ${typeLabels[item.exception_type] || item.exception_type}`}
                type="checkbox"
                checked={checked.includes(item.id)}
                onChange={() => toggle(item.id)}
              />
              <button
                className="min-w-0 text-left"
                onClick={() => setSelected(item)}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={priorityClasses[item.priority]}>
                    {priorityLabels[item.priority]}
                  </Badge>
                  <Badge variant="outline">
                    {typeLabels[item.exception_type] || item.exception_type}
                  </Badge>
                  {item.pipeline_step && (
                    <span className="text-xs text-muted-foreground">
                      Étape : {item.pipeline_step}
                    </span>
                  )}
                </div>
                <p className="mt-3 font-semibold">{item.cause}</p>
                <p className="mt-1 truncate text-sm text-muted-foreground">
                  {item.case_reference
                    ? `${item.case_reference} · ${item.case_title}`
                    : "Incident transverse sans dossier"}
                </p>
              </button>
              <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                {item.locked_by && (
                  <Badge variant="secondary">
                    <Lock className="mr-1 size-3" />
                    En traitement
                  </Badge>
                )}
                <Button variant="outline" onClick={() => setSelected(item)}>
                  Examiner
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      {exceptions.isLoading && (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-32 animate-pulse rounded-xl bg-muted/50"
            />
          ))}
        </div>
      )}
      {exceptions.data?.length === 0 && (
        <Card>
          <CardContent className="grid min-h-64 place-items-center text-center">
            <div>
              <CheckCircle2 className="mx-auto mb-3 size-10 text-success" />
              <p className="font-semibold">Aucune exception pour ces filtres</p>
              <p className="text-sm text-muted-foreground">
                Modifiez les filtres ou actualisez les détections.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(undefined)}
      >
        <DialogContent className="sm:max-w-4xl">
          {selected && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap gap-2">
                  <Badge className={priorityClasses[selected.priority]}>
                    {priorityLabels[selected.priority]}
                  </Badge>
                  <Badge variant="outline">
                    {typeLabels[selected.exception_type] ||
                      selected.exception_type}
                  </Badge>
                </div>
                <DialogTitle>{selected.cause}</DialogTitle>
                <DialogDescription>
                  {selected.case_reference || "Incident transverse"} · étape{" "}
                  {selected.pipeline_step || "non renseignée"}
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-wrap gap-2">
                {selected.case_id && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/cases/${selected.case_id}`}>
                      <Link2 className="size-4" />
                      Ouvrir le dossier
                    </Link>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    mutateItem.mutate({
                      id: selected.id,
                      action: selected.locked_by ? "unlock" : "lock",
                    })
                  }
                >
                  {selected.locked_by ? (
                    <Unlock className="size-4" />
                  ) : (
                    <Lock className="size-4" />
                  )}
                  {selected.locked_by ? "Libérer" : "Prendre en charge"}
                </Button>
                <NativeSelect
                  aria-label="Assigner l’exception"
                  className="min-w-52"
                  value={selected.assigned_to || ""}
                  onChange={(event) =>
                    mutateItem.mutate({
                      id: selected.id,
                      action: "assign",
                      method: "PATCH",
                      body: { user_id: event.target.value || null },
                    })
                  }
                >
                  <option value="">Non assignée</option>
                  {users.data
                    ?.filter((item) => item.is_active)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.full_name}
                      </option>
                    ))}
                </NativeSelect>
                <NativeSelect
                  aria-label="Modifier la priorité"
                  className="min-w-40"
                  value={selected.priority}
                  onChange={(event) =>
                    mutateItem.mutate({
                      id: selected.id,
                      action: "priority",
                      method: "PATCH",
                      body: { priority: event.target.value },
                    })
                  }
                >
                  {Object.entries(priorityLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Tabs defaultValue="analysis">
                <TabsList className="max-w-full overflow-x-auto">
                  <TabsTrigger value="analysis">Analyse</TabsTrigger>
                  <TabsTrigger value="evidence">Preuves</TabsTrigger>
                  <TabsTrigger value="comments">Commentaires</TabsTrigger>
                  <TabsTrigger value="history">Historique</TabsTrigger>
                  <TabsTrigger value="resolve">Résoudre</TabsTrigger>
                </TabsList>
                <TabsContent
                  value="analysis"
                  className="grid gap-4 md:grid-cols-2"
                >
                  <Card>
                    <CardHeader>
                      <CardTitle>Cause et risque</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm">{selected.cause}</p>
                      <Badge className="mt-3" variant="secondary">
                        {riskLabel(selected.risk_level).label}
                      </Badge>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Actions recommandées</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ol className="space-y-2 text-sm">
                        {selected.recommended_actions.map((action, index) => (
                          <li key={action} className="flex gap-2">
                            <span className="font-bold text-primary">
                              {index + 1}.
                            </span>
                            {action}
                          </li>
                        ))}
                      </ol>
                    </CardContent>
                  </Card>
                </TabsContent>
                <TabsContent value="evidence">
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl border bg-muted p-4 font-mono text-xs text-foreground">
                    {JSON.stringify(selected.evidence, null, 2)}
                  </pre>
                </TabsContent>
                <TabsContent value="comments" className="space-y-4">
                  {selected.comments.map((item) => (
                    <div key={item.id} className="rounded-xl border p-3">
                      <p className="text-sm">{item.comment}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {new Date(item.created_at).toLocaleString("fr-FR")}
                      </p>
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <Input
                      aria-label="Ajouter un commentaire"
                      placeholder="Ajouter un commentaire utile…"
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                    />
                    <Button
                      aria-label="Publier le commentaire"
                      disabled={
                        comment.trim().length < 2 || addComment.isPending
                      }
                      size="icon"
                      onClick={() => addComment.mutate(selected.id)}
                    >
                      <MessageSquareText className="size-4" />
                    </Button>
                  </div>
                </TabsContent>
                <TabsContent value="history" className="space-y-3">
                  {selected.history.map((event) => (
                    <div
                      key={event.id}
                      className="flex gap-3 rounded-xl border p-3"
                    >
                      <History className="mt-0.5 size-4 shrink-0 text-primary" />
                      <div>
                        <p className="text-sm font-medium">{event.message}</p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(event.created_at).toLocaleString("fr-FR")}
                        </p>
                      </div>
                    </div>
                  ))}
                  {selected.history.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Aucun changement humain enregistré pour le moment.
                    </p>
                  )}
                </TabsContent>
                <TabsContent value="resolve" className="space-y-3">
                  <Label htmlFor="exception-resolution">
                    Décision et justification
                  </Label>
                  <Textarea
                    id="exception-resolution"
                    className="min-h-28"
                    placeholder="Expliquez ce qui a été vérifié et la décision prise."
                    value={resolution}
                    onChange={(event) => setResolution(event.target.value)}
                  />
                  <Alert>
                    <RefreshCw className="size-4" />
                    <AlertTitle>Recalcul automatique</AlertTitle>
                    <AlertDescription>
                      Les validations et la complétude du dossier seront
                      recalculées avant la clôture.
                    </AlertDescription>
                  </Alert>
                  <Button
                    disabled={
                      resolution.trim().length < 2 || mutateItem.isPending
                    }
                    onClick={() =>
                      mutateItem.mutate({
                        id: selected.id,
                        action: "resolve",
                        body: { resolution, recalculate: true },
                      })
                    }
                  >
                    <CheckCircle2 className="size-4" />
                    Résoudre et recalculer
                  </Button>
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
