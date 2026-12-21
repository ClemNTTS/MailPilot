"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Ellipsis,
  FileText,
  History,
  KeyRound,
  Pencil,
  Plus,
  RotateCw,
  ScrollText,
  Send,
  Trash2,
  Webhook,
} from "lucide-react";
import { FormEvent, useState } from "react";

import { apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type PayloadKind = "case" | "document";
type Connector = {
  id: string;
  name: string;
  connector_type: string;
  endpoint_url: string;
  event_types: string[];
  status: "enabled" | "disabled";
  payload_kind: PayloadKind;
  template: {
    id: string | null;
    name: string | null;
    version: number | null;
    file_type: string | null;
    available: boolean;
    problem: string | null;
  } | null;
  case_type: { family: string; name: string | null } | null;
  has_secret: boolean;
  last_delivery_at: string | null;
  last_delivery_error: string | null;
};
type Delivery = {
  id: string;
  event_type: string;
  case_reference: string | null;
  status: string;
  attempt_count: number;
  response_status: number | null;
  response_excerpt: string | null;
  error: string | null;
  document_filename: string | null;
  is_test: boolean;
  can_retry: boolean;
  created_at: string;
};
type SendResult = {
  status: string;
  response_status: number | null;
  response_excerpt: string | null;
  error: string | null;
};
type Options = {
  templates: {
    id: string;
    name: string;
    version: number;
    file_type: string;
  }[];
  case_types: { id: string; family: string; name: string }[];
  max_document_bytes: number;
};
type Example = {
  headers: Record<string, string>;
  body: unknown;
  signed: boolean;
  max_document_bytes: number;
};
type FormState = {
  name: string;
  endpoint_url: string;
  event_types: string[];
  payload_kind: PayloadKind;
  template_id: string;
  case_type_id: string;
  secret: string;
  secret_visible: boolean;
  remove_secret: boolean;
};

const events: Record<string, { label: string; when: string; detail: string }> =
  {
    "case.completed": {
      label: "Dossier complet sans relecture",
      when: "Quand un dossier est complet sans relecture",
      detail:
        "Toutes les informations sont réunies et personne n’a eu à relire le dossier. Un dossier approuvé par un relecteur n’est pas concerné.",
    },
    "case.approved": {
      label: "Dossier approuvé",
      when: "Quand un dossier est approuvé par un relecteur",
      detail:
        "Un relecteur a validé le dossier. Un dossier complet sans relecture n’est pas concerné.",
    },
    "case.rejected": {
      label: "Dossier rejeté",
      when: "Quand un dossier est rejeté",
      detail: "Un relecteur a refusé le dossier.",
    },
    "case.exception": {
      label: "Intervention nécessaire",
      when: "Quand un dossier demande une intervention",
      detail: "Une revue humaine est nécessaire ou le traitement est bloqué.",
    },
    "case.incomplete": {
      label: "Dossier incomplet",
      when: "Quand il manque des informations",
      detail: "Le dossier attend des pièces ou des réponses.",
    },
  };
// A case ends either on its own or after a review: two events, one choice in the form.
const finished = ["case.completed", "case.approved"];
type Choice = { id: string; events: string[]; when: string; detail: string };
const finishedChoice: Choice = {
  id: "finished",
  events: finished,
  when: "Quand un dossier est terminé (complet ou approuvé)",
  detail:
    "Le dossier est complet sans relecture, ou un relecteur l’a approuvé.",
};
const single = (key: string): Choice => ({
  id: key,
  events: [key],
  when: events[key].when,
  detail: events[key].detail,
});
const coversOneOf = (keys: string[]) =>
  finished.filter((key) => keys.includes(key)).length === 1;
// A connector listening to only one of the two keeps its two separate choices.
const choicesFor = (keys: string[]): Choice[] => [
  ...(coversOneOf(keys) ? finished.map(single) : [finishedChoice]),
  ...Object.keys(events)
    .filter((key) => !finished.includes(key))
    .map(single),
];
const eventLabels = (keys: string[]) =>
  finished.every((key) => keys.includes(key))
    ? [
        "Dossier terminé",
        ...keys
          .filter((key) => !finished.includes(key))
          .map((key) => events[key]?.label ?? key),
      ]
    : keys.map((key) => events[key]?.label ?? key);
const sameSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every((item) => right.includes(item));
const deliveryLabels: Record<string, string> = {
  delivered: "Livré",
  failed: "Échec",
  queued: "En attente",
  sending: "Envoi en cours",
  cancelled: "Annulé",
};
const blank: FormState = {
  name: "",
  endpoint_url: "",
  event_types: finished,
  payload_kind: "case",
  template_id: "",
  case_type_id: "",
  secret: "",
  secret_visible: false,
  remove_secret: false,
};
const verification = `import hashlib, hmac, time

def vient_de_mailpilot(secret: str, headers, corps_brut: bytes) -> bool:
    horodatage = headers["x-mailpilot-timestamp"]
    attendu = "sha256=" + hmac.new(
        secret.encode(), horodatage.encode() + b"." + corps_brut, hashlib.sha256
    ).hexdigest()
    recent = abs(time.time() - int(horodatage)) < 300
    return recent and hmac.compare_digest(
        attendu, headers["x-mailpilot-signature"]
    )`;
const extraction = `import base64, hashlib

document = corps["document"]
fichier = base64.b64decode(document["content"])
assert hashlib.sha256(fichier).hexdigest() == document["sha256"]`;

const megabytes = (bytes: number) => Math.round(bytes / 1048576);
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
function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
          }}
        >
          <Copy data-icon="inline-start" />
          {copied ? "Copié" : "Copier"}
        </Button>
      </div>
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
        {code}
      </pre>
    </div>
  );
}

export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Connector | "new">();
  const [form, setForm] = useState<FormState>(blank);
  // The form as it was opened: saving sends only what differs from it.
  const [initial, setInitial] = useState<FormState>(blank);
  const [history, setHistory] = useState<Connector>();
  const [guide, setGuide] = useState<Connector>();
  const [removing, setRemoving] = useState<Connector>();
  const [tested, setTested] = useState<{ name: string; result: SendResult }>();
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();

  const connectors = useQuery({
    queryKey: ["connectors"],
    queryFn: () => apiJson<Connector[]>("/api/v1/integrations/connectors"),
  });
  const options = useQuery({
    queryKey: ["connectors", "options"],
    queryFn: () => apiJson<Options>("/api/v1/integrations/options"),
  });
  const deliveries = useQuery({
    queryKey: ["connectors", history?.id, "deliveries"],
    queryFn: () =>
      apiJson<Delivery[]>(
        `/api/v1/integrations/connectors/${history?.id}/deliveries`,
      ),
    enabled: Boolean(history),
  });
  const example = useQuery({
    queryKey: ["connectors", guide?.id, "example"],
    queryFn: () =>
      apiJson<Example>(`/api/v1/integrations/connectors/${guide?.id}/example`),
    enabled: Boolean(guide),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["connectors"] });
  const fail = (error: Error) => setNotice({ ok: false, text: error.message });
  const current = editing && editing !== "new" ? editing : undefined;
  const limit = megabytes(options.data?.max_document_bytes ?? 10485760);

  function openForm(item?: Connector) {
    // Editing needs the lists: without them the current template and case type cannot
    // be shown, and saving would silently reset them.
    if (item && !options.data) return;
    const opened: FormState = item
      ? {
          ...blank,
          name: item.name,
          endpoint_url: item.endpoint_url,
          event_types: item.event_types,
          payload_kind: item.payload_kind,
          template_id:
            options.data?.templates.find(
              (template) => template.id === item.template?.id,
            )?.id ?? "",
          case_type_id:
            options.data?.case_types.find(
              (kind) => kind.family === item.case_type?.family,
            )?.id ?? "",
        }
      : blank;
    setForm(opened);
    setInitial(opened);
    save.reset();
    setEditing(item ?? "new");
  }

  const save = useMutation({
    mutationFn: () => {
      const template_id =
        form.payload_kind === "document" ? form.template_id : null;
      if (!current)
        return apiJson<Connector>(
          "/api/v1/integrations/connectors",
          json("POST", {
            name: form.name,
            endpoint_url: form.endpoint_url,
            event_types: form.event_types,
            payload_kind: form.payload_kind,
            template_id,
            case_type_id: form.case_type_id || null,
            enabled: true,
            ...(form.secret ? { secret: form.secret } : {}),
          }),
        );
      // Only what the administrator changed is sent: everything else stays as it is on
      // the server, including a template or a case type this form could not show.
      const body: Record<string, unknown> = {};
      if (form.name !== initial.name) body.name = form.name;
      if (form.endpoint_url !== initial.endpoint_url)
        body.endpoint_url = form.endpoint_url;
      if (!sameSet(form.event_types, initial.event_types))
        body.event_types = form.event_types;
      if (
        form.payload_kind !== initial.payload_kind ||
        form.template_id !== initial.template_id
      ) {
        body.payload_kind = form.payload_kind;
        body.template_id = template_id;
      }
      if (form.case_type_id !== initial.case_type_id)
        body.case_type_id = form.case_type_id || null;
      if (form.secret) body.secret = form.secret;
      if (form.remove_secret && !form.secret) body.remove_secret = true;
      return apiJson<Connector>(
        `/api/v1/integrations/connectors/${current.id}`,
        json("PATCH", body),
      );
    },
    onSuccess: async (item) => {
      const created = !current;
      setEditing(undefined);
      setNotice({
        ok: true,
        text: created
          ? `Connecteur « ${item.name} » créé et activé. Envoyez un test pour vérifier la réception.`
          : `Connecteur « ${item.name} » enregistré.`,
      });
      await refresh();
      if (created) setGuide(item);
    },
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
      apiJson<SendResult>(
        `/api/v1/integrations/connectors/${item.id}/test`,
        json("POST"),
      ),
    onSuccess: async (result, item) => {
      setNotice(undefined);
      setTested({ name: item.name, result });
      await refresh();
    },
    onError: fail,
  });
  const retry = useMutation({
    mutationFn: (item: Delivery) =>
      apiJson<SendResult>(
        `/api/v1/integrations/deliveries/${item.id}/retry`,
        json("POST"),
      ),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (item: Connector) =>
      apiJson<void>(
        `/api/v1/integrations/connectors/${item.id}`,
        json("DELETE"),
      ),
    onSuccess: async (_, item) => {
      setRemoving(undefined);
      setNotice({ ok: true, text: `Connecteur « ${item.name} » supprimé.` });
      await refresh();
    },
    onError: (error: Error) => {
      setRemoving(undefined);
      fail(error);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }
  const picked = (choice: Choice) =>
    choice.events.every((key) => form.event_types.includes(key));
  function flip(choice: Choice) {
    const others = form.event_types.filter(
      (item) => !choice.events.includes(item),
    );
    setForm({
      ...form,
      event_types: picked(choice) ? others : [...others, ...choice.events],
    });
  }
  const choices = choicesFor(initial.event_types);
  const incomplete =
    form.event_types.length === 0 ||
    (form.payload_kind === "document" && !form.template_id);

  return (
    <>
      <PageHeader
        title="Connecteurs sortants"
        description="Prévenez automatiquement un autre outil (ERP, CRM, GED…) quand un dossier avance : MailPilot lui envoie les informations du dossier ou un document rempli. Chaque envoi est signé et historisé."
        actions={
          <Button onClick={() => openForm()}>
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
      {options.isError && (
        <Alert className="mb-4" variant="destructive">
          <AlertDescription>
            La liste des modèles et des types de dossier n’a pas pu être chargée
            : la modification des connecteurs est indisponible. Rechargez la
            page.
          </AlertDescription>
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
                  Un connecteur (ou webhook) envoie les informations d’un
                  dossier, ou un document rempli à partir de ce dossier, vers
                  l’adresse de votre choix dès qu’il change d’état.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Connecteur</TableHead>
                  <TableHead>Quand</TableHead>
                  <TableHead>Ce qui est envoyé</TableHead>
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
                        {eventLabels(item.event_types).map((label) => (
                          <Badge key={label} variant="secondary">
                            {label}
                          </Badge>
                        ))}
                      </div>
                      {item.case_type && (
                        <div className="mt-1 text-xs text-muted-foreground">
                          Uniquement : {item.case_type.name ?? "type supprimé"}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {item.payload_kind === "document" ? (
                        <>
                          <div className="flex items-center gap-1">
                            <FileText className="size-4 text-muted-foreground" />
                            Document « {item.template?.name ?? "modèle"} »
                          </div>
                          {item.template && !item.template.available && (
                            <Badge variant="destructive" className="mt-1">
                              Modèle indisponible
                            </Badge>
                          )}
                        </>
                      ) : (
                        "Informations du dossier"
                      )}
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
                          disabled={test.isPending}
                          onClick={() => test.mutate(item)}
                        >
                          {test.isPending && test.variables?.id === item.id ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <Send data-icon="inline-start" />
                          )}
                          Envoyer un test
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            retry.reset();
                            setHistory(item);
                          }}
                        >
                          <History data-icon="inline-start" />
                          Historique
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Autres actions pour ${item.name}`}
                            >
                              <Ellipsis />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                disabled={!options.data}
                                onSelect={() => openForm(item)}
                              >
                                <Pencil />
                                Modifier
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setGuide(item)}>
                                <ScrollText />
                                Ce que reçoit le destinataire
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setRemoving(item)}
                              >
                                <Trash2 />
                                Supprimer
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(undefined)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>
                {current
                  ? `Modifier « ${current.name} »`
                  : "Nouveau connecteur"}
              </DialogTitle>
              <DialogDescription>
                Indiquez où envoyer, à quel moment, et quoi. MailPilot fait le
                reste à chaque dossier concerné.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="connector-name">Nom</FieldLabel>
                <Input
                  id="connector-name"
                  required
                  minLength={2}
                  maxLength={200}
                  placeholder="GED – fiches fournisseurs"
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="connector-url">
                  Adresse de réception
                </FieldLabel>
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
                <FieldDescription>
                  L’adresse (URL de webhook) fournie par l’outil qui doit
                  recevoir les envois.
                </FieldDescription>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">Quand envoyer ?</FieldLegend>
                <FieldGroup className="gap-3">
                  {choices.map((choice) => (
                    <Field key={choice.id} orientation="horizontal">
                      <Checkbox
                        id={`event-${choice.id}`}
                        checked={picked(choice)}
                        onCheckedChange={() => flip(choice)}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={`event-${choice.id}`}>
                          {choice.when}
                        </FieldLabel>
                        <FieldDescription>{choice.detail}</FieldDescription>
                      </FieldContent>
                    </Field>
                  ))}
                </FieldGroup>
                {coversOneOf(form.event_types) && (
                  <FieldDescription>
                    Ce connecteur ne reçoit qu’une partie des dossiers terminés.
                    Pour les recevoir tous, cochez à la fois « complet sans
                    relecture » et « approuvé par un relecteur ».
                  </FieldDescription>
                )}
              </FieldSet>
              <Field>
                <FieldLabel htmlFor="connector-case-type">
                  Pour quels dossiers ?
                </FieldLabel>
                <NativeSelect
                  id="connector-case-type"
                  value={form.case_type_id}
                  onChange={(event) =>
                    setForm({ ...form, case_type_id: event.target.value })
                  }
                >
                  <option value="">
                    {current?.case_type && !initial.case_type_id
                      ? `Type actuel conservé (${current.case_type.name ?? "supprimé"})`
                      : "Tous les types de dossier"}
                  </option>
                  {options.data?.case_types.map((item) => (
                    <option key={item.id} value={item.id}>
                      Uniquement : {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">Quoi envoyer ?</FieldLegend>
                <Tabs
                  value={form.payload_kind}
                  onValueChange={(value) =>
                    setForm({ ...form, payload_kind: value as PayloadKind })
                  }
                >
                  <TabsList>
                    <TabsTrigger value="case">
                      Les informations du dossier
                    </TabsTrigger>
                    <TabsTrigger value="document">
                      Un document rempli
                    </TabsTrigger>
                  </TabsList>
                  <TabsContent value="case">
                    <p className="text-sm text-muted-foreground">
                      La référence, le statut et toutes les valeurs extraites du
                      dossier, dans un format lisible par un autre logiciel
                      (JSON).
                    </p>
                  </TabsContent>
                  <TabsContent value="document">
                    <Field>
                      <FieldLabel htmlFor="connector-template">
                        Modèle de document
                      </FieldLabel>
                      <NativeSelect
                        id="connector-template"
                        required={form.payload_kind === "document"}
                        value={form.template_id}
                        onChange={(event) =>
                          setForm({ ...form, template_id: event.target.value })
                        }
                      >
                        <option value="">Choisir un modèle publié…</option>
                        {options.data?.templates.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} (.{item.file_type}, version{" "}
                            {item.version})
                          </option>
                        ))}
                      </NativeSelect>
                      <FieldDescription>
                        {options.data && !options.data.templates.length
                          ? "Aucun modèle publié : importez et publiez un modèle dans « Templates » avant de créer ce connecteur."
                          : `MailPilot remplit ce modèle avec le dossier, puis envoie le fichier accompagné des informations du dossier. La dernière version publiée est toujours utilisée. Taille maximale : ${limit} Mo.`}
                      </FieldDescription>
                    </Field>
                  </TabsContent>
                </Tabs>
              </FieldSet>
              <Field>
                <FieldLabel htmlFor="connector-secret">
                  Secret de signature
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="connector-secret"
                    type={form.secret_visible ? "text" : "password"}
                    autoComplete="off"
                    minLength={16}
                    placeholder={
                      current?.has_secret
                        ? "Laisser vide pour conserver le secret actuel"
                        : "16 caractères au minimum"
                    }
                    value={form.secret}
                    onChange={(event) =>
                      setForm({ ...form, secret: event.target.value })
                    }
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      onClick={() =>
                        setForm({
                          ...form,
                          secret: randomSecret(),
                          secret_visible: true,
                          remove_secret: false,
                        })
                      }
                    >
                      <KeyRound data-icon="inline-start" />
                      Générer
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  Recommandé. Il permet au destinataire de vérifier que l’envoi
                  vient bien de MailPilot.{" "}
                  {form.secret_visible && form.secret
                    ? "Copiez-le maintenant et donnez-le à l’outil destinataire : il ne sera plus affiché."
                    : "MailPilot ne le réaffiche jamais."}
                </FieldDescription>
              </Field>
              {current?.has_secret && !form.secret && (
                <Field orientation="horizontal">
                  <Checkbox
                    id="connector-remove-secret"
                    checked={form.remove_secret}
                    onCheckedChange={(checked) =>
                      setForm({ ...form, remove_secret: checked === true })
                    }
                  />
                  <FieldLabel htmlFor="connector-remove-secret">
                    Ne plus signer les envois (déconseillé)
                  </FieldLabel>
                </Field>
              )}
            </FieldGroup>
            {save.isError && (
              <Alert variant="destructive">
                <AlertDescription>{save.error.message}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button disabled={save.isPending || incomplete}>
                {save.isPending && <Spinner data-icon="inline-start" />}
                {current ? "Enregistrer" : "Créer et activer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(tested)}
        onOpenChange={(open) => !open && setTested(undefined)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Test · {tested?.name}</DialogTitle>
            <DialogDescription>
              Un dossier d’exemple, marqué comme test, vient d’être envoyé.
              Aucun dossier réel n’a été transmis.
            </DialogDescription>
          </DialogHeader>
          {tested && (
            <div className="flex flex-col gap-3">
              <Alert
                variant={
                  tested.result.status === "delivered"
                    ? "default"
                    : "destructive"
                }
              >
                <AlertTitle>
                  {tested.result.status === "delivered"
                    ? "Le destinataire a bien reçu l’envoi"
                    : "L’envoi n’a pas abouti"}
                  {tested.result.response_status
                    ? ` · code ${tested.result.response_status}`
                    : ""}
                </AlertTitle>
                {tested.result.error && (
                  <AlertDescription>{tested.result.error}</AlertDescription>
                )}
              </Alert>
              {tested.result.response_excerpt && (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">
                    Réponse du destinataire
                  </span>
                  <pre className="max-h-40 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                    {tested.result.response_excerpt}
                  </pre>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(guide)}
        onOpenChange={(open) => !open && setGuide(undefined)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Ce que reçoit le destinataire</DialogTitle>
            <DialogDescription>
              À transmettre à la personne qui configure l’outil destinataire de
              « {guide?.name} ». MailPilot envoie une requête POST en JSON et
              attend une réponse 2xx en moins de 10 secondes.
            </DialogDescription>
          </DialogHeader>
          {example.isLoading || !example.data ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              <CodeBlock
                label="En-têtes"
                code={Object.entries(example.data.headers)
                  .map(([key, value]) => `${key}: ${value}`)
                  .join("\n")}
              />
              <CodeBlock
                label="Corps (exemple)"
                code={JSON.stringify(example.data.body, null, 2)}
              />
              {guide?.payload_kind === "document" && (
                <CodeBlock
                  label={`Récupérer le fichier (${megabytes(example.data.max_document_bytes)} Mo au maximum)`}
                  code={extraction}
                />
              )}
              {example.data.signed ? (
                <CodeBlock
                  label="Vérifier la signature (Python)"
                  code={verification}
                />
              ) : (
                <Alert>
                  <AlertDescription>
                    Ce connecteur n’a pas de secret : le destinataire ne peut
                    pas vérifier l’origine des envois. Ajoutez-en un avec «
                    Modifier ».
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-sm text-muted-foreground">
                La signature couvre l’horodatage et le corps exact de la
                requête, document compris. Un envoi de test porte{" "}
                <code>&quot;test&quot;: true</code> et l’événement{" "}
                <code>integration.test</code>. Les redirections ne sont pas
                suivies.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer « {removing?.name} » ?</DialogTitle>
            <DialogDescription>
              Plus aucun envoi ne partira vers cette adresse et l’historique de
              ses envois sera effacé. Le journal d’audit conserve la trace de la
              suppression. Pour une pause, désactivez plutôt le connecteur.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(undefined)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => removing && remove.mutate(removing)}
            >
              {remove.isPending && <Spinner data-icon="inline-start" />}
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(history)}
        onOpenChange={(open) => !open && setHistory(undefined)}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Historique · {history?.name}</DialogTitle>
            <DialogDescription>
              Les 100 derniers envois. Un envoi refusé par le destinataire est
              retenté automatiquement, trois tentatives au total ; un envoi en
              échec peut aussi être relancé ici.
            </DialogDescription>
          </DialogHeader>
          {retry.isError && (
            <Alert variant="destructive">
              <AlertDescription>{retry.error.message}</AlertDescription>
            </Alert>
          )}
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
                    <TableHead>Envoi</TableHead>
                    <TableHead>Résultat</TableHead>
                    <TableHead>Tentatives</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.data.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{moment(item.created_at)}</TableCell>
                      <TableCell>
                        <div>
                          {item.is_test
                            ? "Test"
                            : (events[item.event_type]?.label ??
                              item.event_type)}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {item.document_filename ?? item.case_reference}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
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
                          <div className="mt-1 max-w-sm text-xs text-muted-foreground">
                            {item.error}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>{item.attempt_count}</TableCell>
                      <TableCell>
                        {item.can_retry && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={retry.isPending}
                            onClick={() => retry.mutate(item)}
                          >
                            {retry.isPending &&
                            retry.variables?.id === item.id ? (
                              <Spinner data-icon="inline-start" />
                            ) : (
                              <RotateCw data-icon="inline-start" />
                            )}
                            Relancer
                          </Button>
                        )}
                      </TableCell>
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
