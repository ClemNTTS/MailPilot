"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Plus, Send, Webhook } from "lucide-react";
import { FormEvent, useState } from "react";

import { apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Connector = {
  id: string;
  name: string;
  connector_type: string;
  endpoint_url: string;
  event_types: string[];
  status: "enabled" | "disabled";
  has_secret: boolean;
  last_delivery_at: string | null;
  last_delivery_error: string | null;
};
type Delivery = {
  id: string;
  event_type: string;
  status: string;
  attempt_count: number;
  response_status: number | null;
  error: string | null;
  created_at: string;
};
type TestResult = {
  status: string;
  response_status: number | null;
  error: string | null;
};

const events: Record<string, string> = {
  "case.completed": "Dossier complet",
  "case.approved": "Dossier approuvé",
  "case.rejected": "Dossier rejeté",
  "case.exception": "Revue humaine ou blocage",
  "case.incomplete": "Dossier incomplet",
};
const types: Record<string, string> = {
  generic_http: "HTTP générique",
  erp: "ERP",
  crm: "CRM",
  ged: "GED",
};
const deliveryLabels: Record<string, string> = {
  delivered: "Livré",
  failed: "Échec",
  queued: "En attente",
  cancelled: "Annulé",
};
const moment = (value: string | null) =>
  value
    ? new Date(`${value}Z`).toLocaleString("fr-FR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [history, setHistory] = useState<Connector>();
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [form, setForm] = useState({
    name: "",
    connector_type: "generic_http",
    endpoint_url: "",
    secret: "",
    event_types: ["case.completed"],
  });
  const connectors = useQuery({
    queryKey: ["connectors"],
    queryFn: () => apiJson<Connector[]>("/api/v1/integrations/connectors"),
  });
  const deliveries = useQuery({
    queryKey: ["connectors", history?.id, "deliveries"],
    queryFn: () =>
      apiJson<Delivery[]>(
        `/api/v1/integrations/connectors/${history?.id}/deliveries`,
      ),
    enabled: Boolean(history),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["connectors"] });
  const fail = (error: Error) => setNotice({ ok: false, text: error.message });

  const create = useMutation({
    mutationFn: () =>
      apiJson<Connector>(
        "/api/v1/integrations/connectors",
        json("POST", {
          ...form,
          secret: form.secret || null,
          enabled: true,
        }),
      ),
    onSuccess: async (item) => {
      setCreating(false);
      setForm({ ...form, name: "", endpoint_url: "", secret: "" });
      setNotice({ ok: true, text: `Connecteur « ${item.name} » créé.` });
      await refresh();
    },
    onError: fail,
  });
  const toggle = useMutation({
    mutationFn: (item: Connector) =>
      apiJson<Connector>(
        `/api/v1/integrations/connectors/${item.id}`,
        json("PATCH", { enabled: item.status !== "enabled" }),
      ),
    onSuccess: refresh,
    onError: fail,
  });
  const test = useMutation({
    mutationFn: (item: Connector) =>
      apiJson<TestResult>(
        `/api/v1/integrations/connectors/${item.id}/test`,
        json("POST"),
      ),
    onSuccess: async (result, item) => {
      setNotice(
        result.status === "delivered"
          ? {
              ok: true,
              text: `« ${item.name} » a répondu ${result.response_status}.`,
            }
          : {
              ok: false,
              text: `« ${item.name} » : ${result.error ?? "envoi refusé"}`,
            },
      );
      await refresh();
    },
    onError: fail,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }
  function flip(key: string) {
    const has = form.event_types.includes(key);
    setForm({
      ...form,
      event_types: has
        ? form.event_types.filter((item) => item !== key)
        : [...form.event_types, key],
    });
  }

  return (
    <>
      <PageHeader
        title="Connecteurs sortants"
        description="Envoyez chaque dossier traité vers votre ERP, votre CRM ou votre GED. Chaque envoi est signé et historisé."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            Nouveau connecteur
          </Button>
        }
      />
      {notice && (
        <Alert className="mb-4" variant={notice.ok ? "default" : "destructive"}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardContent>
          {connectors.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !connectors.data?.length ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Webhook />
                </EmptyMedia>
                <EmptyTitle>Aucun connecteur</EmptyTitle>
                <EmptyDescription>
                  Un connecteur reçoit les données d’un dossier dès qu’il change
                  d’état.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Connecteur</TableHead>
                  <TableHead>Événements</TableHead>
                  <TableHead>Dernier envoi</TableHead>
                  <TableHead>Actif</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {connectors.data.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="font-medium">{item.name}</div>
                      <div className="max-w-xs truncate text-xs text-muted-foreground">
                        {types[item.connector_type] ?? item.connector_type} ·{" "}
                        {item.endpoint_url}
                      </div>
                      {!item.has_secret && (
                        <div className="text-xs text-muted-foreground">
                          Envois non signés
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {item.event_types.map((key) => (
                          <Badge key={key} variant="secondary">
                            {events[key] ?? key}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>
                      {item.last_delivery_error ? (
                        <Badge variant="destructive">Échec</Badge>
                      ) : (
                        moment(item.last_delivery_at)
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        aria-label={`Activer ${item.name}`}
                        checked={item.status === "enabled"}
                        disabled={toggle.isPending}
                        onCheckedChange={() => toggle.mutate(item)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={item.status !== "enabled" || test.isPending}
                          onClick={() => test.mutate(item)}
                        >
                          <Send data-icon="inline-start" />
                          Tester
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setHistory(item)}
                        >
                          <History data-icon="inline-start" />
                          Historique
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>Nouveau connecteur</DialogTitle>
              <DialogDescription>
                MailPilot enverra une requête POST en JSON à cette adresse.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="connector-name">Nom</Label>
              <Input
                id="connector-name"
                required
                minLength={2}
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
              <div className="flex flex-col gap-2">
                <Label htmlFor="connector-type">Type</Label>
                <NativeSelect
                  id="connector-type"
                  value={form.connector_type}
                  onChange={(event) =>
                    setForm({ ...form, connector_type: event.target.value })
                  }
                >
                  {Object.entries(types).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="connector-url">Adresse</Label>
                <Input
                  id="connector-url"
                  type="url"
                  required
                  placeholder="https://erp.exemple.fr/webhooks/mailpilot"
                  value={form.endpoint_url}
                  onChange={(event) =>
                    setForm({ ...form, endpoint_url: event.target.value })
                  }
                />
              </div>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">
                Événements envoyés
              </legend>
              {Object.entries(events).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={form.event_types.includes(key)}
                    onChange={() => flip(key)}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-col gap-2">
              <Label htmlFor="connector-secret">Secret de signature</Label>
              <Input
                id="connector-secret"
                type="password"
                autoComplete="off"
                value={form.secret}
                onChange={(event) =>
                  setForm({ ...form, secret: event.target.value })
                }
              />
              <p className="text-xs text-muted-foreground">
                Recommandé. Signe l’horodatage et le contenu de chaque envoi
                (en-têtes x-mailpilot-timestamp et x-mailpilot-signature).
              </p>
            </div>
            {create.isError && (
              <Alert variant="destructive">
                <AlertDescription>{create.error.message}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                disabled={create.isPending || form.event_types.length === 0}
              >
                Créer et activer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(history)}
        onOpenChange={(open) => !open && setHistory(undefined)}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Historique · {history?.name}</DialogTitle>
            <DialogDescription>
              Les 100 derniers envois. Un envoi en échec est retenté trois fois.
            </DialogDescription>
          </DialogHeader>
          {deliveries.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : !deliveries.data?.length ? (
            <p className="text-sm text-muted-foreground">Aucun envoi.</p>
          ) : (
            <div className="max-h-96 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Événement</TableHead>
                    <TableHead>Résultat</TableHead>
                    <TableHead>Tentatives</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.data.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{moment(item.created_at)}</TableCell>
                      <TableCell>
                        {events[item.event_type] ??
                          (item.event_type === "integration.test"
                            ? "Test"
                            : item.event_type)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.status === "delivered"
                              ? "success"
                              : item.status === "failed"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {deliveryLabels[item.status] ?? item.status}
                          {item.response_status
                            ? ` · ${item.response_status}`
                            : ""}
                        </Badge>
                        {item.error && (
                          <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground">
                            {item.error}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>{item.attempt_count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
