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
import { useLocale, useTranslations } from "use-intl";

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
import { intlLocale, type T } from "@/lib/i18n";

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

// The events a connector can listen to; each has its texts in `messages/*/integrations.json`.
const eventKeys = [
  "case.completed",
  "case.approved",
  "case.rejected",
  "case.exception",
  "case.incomplete",
] as const;
type EventKey = (typeof eventKeys)[number];
type EventId =
  | "finished"
  | "case_completed"
  | "case_approved"
  | "case_rejected"
  | "case_exception"
  | "case_incomplete";
const isEvent = (key: string): key is EventKey =>
  (eventKeys as readonly string[]).includes(key);
const eventId = (key: EventKey) => key.replace(".", "_") as EventId;
/** The name of an event; one the screens do not know is shown as the server names it. */
const eventLabel = (t: T, key: string) =>
  isEvent(key) ? t(`integrations.events.${eventId(key)}.label`) : key;
// A case ends either on its own or after a review: two events, one choice in the form.
const finished: string[] = ["case.completed", "case.approved"];
type Choice = { id: string; events: string[]; text: EventId };
const finishedChoice: Choice = {
  id: "finished",
  events: finished,
  text: "finished",
};
const single = (key: EventKey): Choice => ({
  id: key,
  events: [key],
  text: eventId(key),
});
const coversOneOf = (keys: string[]) =>
  finished.filter((key) => keys.includes(key)).length === 1;
// A connector listening to only one of the two keeps its two separate choices.
const choicesFor = (keys: string[]): Choice[] => [
  ...(coversOneOf(keys)
    ? eventKeys.filter((key) => finished.includes(key)).map(single)
    : [finishedChoice]),
  ...eventKeys.filter((key) => !finished.includes(key)).map(single),
];
const eventLabels = (t: T, keys: string[]) =>
  finished.every((key) => keys.includes(key))
    ? [
        t("integrations.events.finished.label"),
        ...keys
          .filter((key) => !finished.includes(key))
          .map((key) => eventLabel(t, key)),
      ]
    : keys.map((key) => eventLabel(t, key));
const sameSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every((item) => right.includes(item));
const deliveryStatuses = [
  "delivered",
  "failed",
  "queued",
  "sending",
  "cancelled",
] as const;
/** The state of a delivery; one the screens do not know is shown as the server names it. */
const deliveryLabel = (t: T, status: string) => {
  const known = deliveryStatuses.find((item) => item === status);
  return known ? t(`integrations.delivery.${known}`) : status;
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
const moment = (locale: string, value: string | null) =>
  value
    ? new Date(`${value}Z`).toLocaleString(locale, {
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
  const t = useTranslations();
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
          {copied ? t("common.copied") : t("common.copy")}
        </Button>
      </div>
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
        {code}
      </pre>
    </div>
  );
}

export default function IntegrationsPage() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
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
          ? t("integrations.notices.created", { name: item.name })
          : t("integrations.notices.saved", { name: item.name }),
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
      setNotice({
        ok: true,
        text: t("integrations.notices.deleted", { name: item.name }),
      });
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
        title={t("integrations.title")}
        description={t("integrations.description")}
        actions={
          <Button onClick={() => openForm()}>
            <Plus data-icon="inline-start" />
            {t("integrations.new")}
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
          <AlertDescription>{t("integrations.optionsError")}</AlertDescription>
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
                <EmptyTitle>{t("integrations.empty.title")}</EmptyTitle>
                <EmptyDescription>
                  {t("integrations.empty.description")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("integrations.list.connector")}</TableHead>
                  <TableHead>{t("integrations.list.when")}</TableHead>
                  <TableHead>{t("integrations.list.payload")}</TableHead>
                  <TableHead>{t("integrations.list.lastDelivery")}</TableHead>
                  <TableHead>{t("common.active")}</TableHead>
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
                          {t("integrations.list.unsigned")}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {eventLabels(t, item.event_types).map((label) => (
                          <Badge key={label} variant="secondary">
                            {label}
                          </Badge>
                        ))}
                      </div>
                      {item.case_type && (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {item.case_type.name
                            ? t("integrations.list.onlyType", {
                                name: item.case_type.name,
                              })
                            : t("integrations.list.onlyDeletedType")}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {item.payload_kind === "document" ? (
                        <>
                          <div className="flex items-center gap-1">
                            <FileText className="size-4 text-muted-foreground" />
                            {item.template?.name
                              ? t("integrations.list.document", {
                                  name: item.template.name,
                                })
                              : t("integrations.list.documentUnnamed")}
                          </div>
                          {item.template && !item.template.available && (
                            <Badge variant="destructive" className="mt-1">
                              {t("integrations.list.templateUnavailable")}
                            </Badge>
                          )}
                        </>
                      ) : (
                        t("integrations.list.caseData")
                      )}
                    </TableCell>
                    <TableCell>
                      {item.last_delivery_error ? (
                        <Badge variant="destructive">
                          {t("integrations.delivery.failed")}
                        </Badge>
                      ) : (
                        moment(locale, item.last_delivery_at)
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        aria-label={t("integrations.list.enable", {
                          name: item.name,
                        })}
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
                          {t("integrations.list.sendTest")}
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
                          {t("integrations.list.history")}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("integrations.list.moreActions", {
                                name: item.name,
                              })}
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
                                {t("common.edit")}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setGuide(item)}>
                                <ScrollText />
                                {t("integrations.list.guide")}
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuGroup>
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setRemoving(item)}
                              >
                                <Trash2 />
                                {t("common.delete")}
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
                  ? t("integrations.form.editTitle", { name: current.name })
                  : t("integrations.new")}
              </DialogTitle>
              <DialogDescription>
                {t("integrations.form.description")}
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="connector-name">
                  {t("common.name")}
                </FieldLabel>
                <Input
                  id="connector-name"
                  required
                  minLength={2}
                  maxLength={200}
                  placeholder={t("integrations.form.namePlaceholder")}
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="connector-url">
                  {t("integrations.form.url")}
                </FieldLabel>
                <Input
                  id="connector-url"
                  type="url"
                  required
                  placeholder={t("integrations.form.urlPlaceholder")}
                  value={form.endpoint_url}
                  onChange={(event) =>
                    setForm({ ...form, endpoint_url: event.target.value })
                  }
                />
                <FieldDescription>
                  {t("integrations.form.urlHint")}
                </FieldDescription>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">
                  {t("integrations.form.when")}
                </FieldLegend>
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
                          {t(`integrations.events.${choice.text}.when`)}
                        </FieldLabel>
                        <FieldDescription>
                          {t(`integrations.events.${choice.text}.detail`)}
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  ))}
                </FieldGroup>
                {coversOneOf(form.event_types) && (
                  <FieldDescription>
                    {t("integrations.form.partial")}
                  </FieldDescription>
                )}
              </FieldSet>
              <Field>
                <FieldLabel htmlFor="connector-case-type">
                  {t("integrations.form.caseType")}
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
                      ? current.case_type.name
                        ? t("integrations.form.currentTypeKept", {
                            name: current.case_type.name,
                          })
                        : t("integrations.form.currentTypeKeptDeleted")
                      : t("integrations.form.allTypes")}
                  </option>
                  {options.data?.case_types.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t("integrations.list.onlyType", { name: item.name })}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">
                  {t("integrations.form.what")}
                </FieldLegend>
                <Tabs
                  value={form.payload_kind}
                  onValueChange={(value) =>
                    setForm({ ...form, payload_kind: value as PayloadKind })
                  }
                >
                  <TabsList>
                    <TabsTrigger value="case">
                      {t("integrations.form.caseTab")}
                    </TabsTrigger>
                    <TabsTrigger value="document">
                      {t("integrations.form.documentTab")}
                    </TabsTrigger>
                  </TabsList>
                  <TabsContent value="case">
                    <p className="text-sm text-muted-foreground">
                      {t("integrations.form.caseHint")}
                    </p>
                  </TabsContent>
                  <TabsContent value="document">
                    <Field>
                      <FieldLabel htmlFor="connector-template">
                        {t("integrations.form.template")}
                      </FieldLabel>
                      <NativeSelect
                        id="connector-template"
                        required={form.payload_kind === "document"}
                        value={form.template_id}
                        onChange={(event) =>
                          setForm({ ...form, template_id: event.target.value })
                        }
                      >
                        <option value="">
                          {t("integrations.form.chooseTemplate")}
                        </option>
                        {options.data?.templates.map((item) => (
                          <option key={item.id} value={item.id}>
                            {t("integrations.form.templateOption", {
                              name: item.name,
                              fileType: item.file_type,
                              version: String(item.version),
                            })}
                          </option>
                        ))}
                      </NativeSelect>
                      <FieldDescription>
                        {options.data && !options.data.templates.length
                          ? t("integrations.form.noTemplate")
                          : t("integrations.form.templateHint", {
                              limit: String(limit),
                            })}
                      </FieldDescription>
                    </Field>
                  </TabsContent>
                </Tabs>
              </FieldSet>
              <Field>
                <FieldLabel htmlFor="connector-secret">
                  {t("integrations.form.secret")}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="connector-secret"
                    type={form.secret_visible ? "text" : "password"}
                    autoComplete="off"
                    minLength={16}
                    placeholder={
                      current?.has_secret
                        ? t("integrations.form.secretKeep")
                        : t("integrations.form.secretMin")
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
                      {t("integrations.form.generate")}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  {form.secret_visible && form.secret
                    ? t("integrations.form.secretHintShown")
                    : t("integrations.form.secretHint")}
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
                    {t("integrations.form.removeSecret")}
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
                {current
                  ? t("common.save")
                  : t("integrations.form.createSubmit")}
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
            <DialogTitle>
              {t("integrations.test.title", { name: tested?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("integrations.test.description")}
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
                  {tested.result.response_status
                    ? t(
                        tested.result.status === "delivered"
                          ? "integrations.test.deliveredCode"
                          : "integrations.test.failedCode",
                        { code: String(tested.result.response_status) },
                      )
                    : t(
                        tested.result.status === "delivered"
                          ? "integrations.test.delivered"
                          : "integrations.test.failed",
                      )}
                </AlertTitle>
                {tested.result.error && (
                  <AlertDescription>{tested.result.error}</AlertDescription>
                )}
              </Alert>
              {tested.result.response_excerpt && (
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">
                    {t("integrations.test.response")}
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
            <DialogTitle>{t("integrations.list.guide")}</DialogTitle>
            <DialogDescription>
              {t("integrations.guide.description", { name: guide?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          {example.isLoading || !example.data ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              <CodeBlock
                label={t("integrations.guide.headers")}
                code={Object.entries(example.data.headers)
                  .map(([key, value]) => `${key}: ${value}`)
                  .join("\n")}
              />
              <CodeBlock
                label={t("integrations.guide.body")}
                code={JSON.stringify(example.data.body, null, 2)}
              />
              {guide?.payload_kind === "document" && (
                <CodeBlock
                  label={t("integrations.guide.extract", {
                    limit: String(megabytes(example.data.max_document_bytes)),
                  })}
                  code={extraction}
                />
              )}
              {example.data.signed ? (
                <CodeBlock
                  label={t("integrations.guide.verify")}
                  code={verification}
                />
              ) : (
                <Alert>
                  <AlertDescription>
                    {t("integrations.guide.noSecret")}
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-sm text-muted-foreground">
                {t.rich("integrations.guide.signature", {
                  code: (chunks) => <code>{chunks}</code>,
                })}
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
            <DialogTitle>
              {t("integrations.remove.title", { name: removing?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("integrations.remove.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => removing && remove.mutate(removing)}
            >
              {remove.isPending && <Spinner data-icon="inline-start" />}
              {t("common.delete")}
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
            <DialogTitle>
              {t("integrations.history.title", { name: history?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("integrations.history.description")}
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
            <p className="text-sm text-muted-foreground">
              {t("integrations.history.empty")}
            </p>
          ) : (
            <div className="max-h-96 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.date")}</TableHead>
                    <TableHead>{t("integrations.history.delivery")}</TableHead>
                    <TableHead>{t("integrations.history.result")}</TableHead>
                    <TableHead>{t("integrations.history.attempts")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.data.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{moment(locale, item.created_at)}</TableCell>
                      <TableCell>
                        <div>
                          {item.is_test
                            ? t("integrations.history.test")
                            : eventLabel(t, item.event_type)}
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
                          {item.response_status
                            ? t("integrations.history.resultWithCode", {
                                label: deliveryLabel(t, item.status),
                                code: String(item.response_status),
                              })
                            : deliveryLabel(t, item.status)}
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
                            {t("integrations.history.retry")}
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
