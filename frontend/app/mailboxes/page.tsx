"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  ExternalLink,
  KeyRound,
  Link2Off,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { useLocale, useTranslations } from "use-intl";
import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { IgnoredEmailsCard } from "@/components/mailboxes/ignored-emails-card";
import { ProviderLogo } from "@/components/provider-logo";
import { intlLocale, type T } from "@/lib/i18n";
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

type Mailbox = {
  id: string;
  name: string;
  email_address: string;
  provider: string;
  host: string;
  port: number;
  smtp_host?: string;
  smtp_port: number;
  smtp_security: "auto" | "ssl" | "starttls" | "plain";
  username: string;
  use_tls: boolean;
  sync_enabled: boolean;
  auto_reply_enabled: boolean;
  case_type_id?: string;
  status: string;
  last_uid_processed?: number;
  last_sync_at?: string;
  last_sync_duration_ms?: number;
  last_sync_message_count?: number;
  last_sync_error?: string;
  auth_mode: "password" | "oauth";
};
type CaseType = { id: string; name: string; status?: string };
type Diagnostic = {
  service: string;
  ok: boolean;
  message: string;
  suggestion?: string;
};
type ProviderPreset = {
  id: string;
  label: string;
  description: string;
  imap_host: string;
  imap_port: number;
  imap_tls: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_security: "auto" | "ssl" | "starttls" | "plain";
  username_hint: string;
  credential_hint: string;
  help_url?: string;
  requires_app_password: boolean;
  oauth_ready: boolean;
  oauth_demo: boolean;
  oauth_provider?: "gmail" | "microsoft" | null;
  password_supported: boolean;
  setup_steps: string[];
  setup_url?: string | null;
  notice?: string | null;
  domains: string[];
};
type Detection = { provider: ProviderPreset; confidence: number };

function buildSchema(t: T) {
  return z.object({
    provider: z.string().min(2),
    name: z.string().trim(),
    email_address: z.string().trim().email(t("mailboxes.validation.email")),
    host: z.string().trim().min(3, t("mailboxes.validation.imapHost")),
    port: z.coerce.number<number>().int().min(1).max(65535),
    smtp_host: z.string().trim().min(3, t("mailboxes.validation.smtpHost")),
    smtp_port: z.coerce.number<number>().int().min(1).max(65535),
    smtp_security: z.enum(["auto", "ssl", "starttls", "plain"]),
    username: z.string().trim(),
    password: z.string(),
    use_tls: z.boolean(),
    sync_enabled: z.boolean(),
    auto_reply_enabled: z.boolean(),
    case_type_id: z.string(),
  });
}
type FormValues = z.infer<ReturnType<typeof buildSchema>>;

const defaults: FormValues = {
  provider: "custom",
  name: "",
  email_address: "",
  host: "",
  port: 993,
  smtp_host: "",
  smtp_port: 465,
  smtp_security: "auto",
  username: "",
  password: "",
  use_tls: true,
  sync_enabled: true,
  auto_reply_enabled: true,
  case_type_id: "",
};

/**
 * A box that only sends: its IMAP host is under `.invalid`, a name reserved to
 * never resolve, and it is not collected. The demo Mailpit box is one.
 */
function isSendOnly(mailbox: Mailbox) {
  return mailbox.host.endsWith(".invalid") && !mailbox.sync_enabled;
}

function mailboxStatusLabel(t: T, status: string) {
  if (status === "connected_simulated")
    return t("mailboxes.status.connectedSimulated");
  if (status === "connected") return t("mailboxes.status.connected");
  if (status === "failed") return t("mailboxes.status.failed");
  if (status === "syncing") return t("mailboxes.status.syncing");
  return t("mailboxes.status.pending");
}

/** The company behind a one-click connection: a proper noun, the same in every language. */
function oauthCompany(provider: ProviderPreset["oauth_provider"]) {
  return provider === "gmail" ? "Google" : "Microsoft";
}

export default function MailboxesPage() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const schema = useMemo(() => buildSchema(t), [t]);
  const queryClient = useQueryClient();
  const can = useCan();
  const [editing, setEditing] = useState<Mailbox>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [connectionMethod, setConnectionMethod] = useState<
    "password" | "oauth"
  >("password");
  const [oauthMailbox, setOauthMailbox] = useState<Mailbox>();
  const [detectionMessage, setDetectionMessage] = useState("");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [recognised, setRecognised] = useState(false);
  const [detecting, setDetecting] = useState(false);
  // Once someone picks a service by hand, the address no longer overrides it.
  const [manualChoice, setManualChoice] = useState(false);
  const [diagnostic, setDiagnostic] = useState<{
    mailbox: Mailbox;
    checks: Diagnostic[];
    message: string;
  }>();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });

  const mailboxes = useQuery({
    queryKey: ["mailboxes"],
    queryFn: () => apiList<Mailbox>("/api/v1/mailboxes"),
    refetchInterval: 30_000,
  });
  const caseTypes = useQuery({
    queryKey: ["case-types"],
    queryFn: () => apiList<CaseType>("/api/v1/case-types"),
    enabled: can("case_types.view"),
  });
  const providers = useQuery({
    queryKey: ["mail-providers"],
    queryFn: () => apiJson<ProviderPreset[]>("/api/v1/mailboxes/providers"),
  });
  const emailAddress = form.watch("email_address");
  const selectedProviderId = form.watch("provider");
  const selectedProvider = providers.data?.find(
    (provider) => provider.id === selectedProviderId,
  );

  useEffect(() => {
    if (editing || manualChoice || !providers.data) return;
    const domain = emailAddress.split("@")[1]?.trim().toLowerCase() ?? "";
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(domain)) return;
    const known = providers.data.find((provider) =>
      provider.domains.includes(domain),
    );
    if (known) {
      fillFrom(known, t("mailboxes.form.recognisedFromAddress"));
      return;
    }
    // A company address says nothing by its name: ask who hosts the domain's mail.
    let cancelled = false;
    setDetecting(true);
    const timer = setTimeout(async () => {
      try {
        const found = await apiJson<Detection>(
          `/api/v1/mailboxes/providers/detect?domain=${encodeURIComponent(domain)}`,
        );
        if (cancelled) return;
        if (found.confidence > 0)
          fillFrom(
            found.provider,
            t("mailboxes.form.recognisedFromDomain", { domain }),
          );
        else setRecognised(false);
      } catch {
        if (!cancelled) setRecognised(false);
      } finally {
        if (!cancelled) setDetecting(false);
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // fillFrom only writes form values and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, emailAddress, manualChoice, providers.data]);

  useEffect(() => {
    // One type of case: no need to make anyone choose it.
    if (editing || !dialogOpen || caseTypes.data?.length !== 1) return;
    if (!form.getValues("case_type_id"))
      form.setValue("case_type_id", caseTypes.data[0].id);
  }, [caseTypes.data, dialogOpen, editing, form]);

  function fillFrom(provider: ProviderPreset, message: string) {
    form.setValue("provider", provider.id, { shouldDirty: true });
    form.setValue("host", provider.imap_host, { shouldValidate: true });
    form.setValue("port", provider.imap_port);
    form.setValue("use_tls", provider.imap_tls);
    form.setValue("smtp_host", provider.smtp_host, { shouldValidate: true });
    form.setValue("smtp_port", provider.smtp_port);
    form.setValue("smtp_security", provider.smtp_security);
    if (provider.id === "mailpit") {
      form.setValue("username", "");
      form.setValue("password", "");
    }
    setDetectionMessage(message);
    setRecognised(true);
    setShowAdvanced(provider.id === "custom");
    setConnectionMethod(provider.oauth_ready ? "oauth" : "password");
  }

  const save = useMutation({
    mutationFn: async (values: FormValues) => {
      if (
        !editing &&
        values.provider !== "mailpit" &&
        connectionMethod === "password" &&
        !values.password
      )
        throw new Error(t("mailboxes.validation.passwordRequired"));
      const payload: Record<string, unknown> = {
        ...values,
        name: values.name || values.email_address,
        username: values.username || values.email_address,
        case_type_id: values.case_type_id || null,
        auth_mode: connectionMethod,
      };
      if (editing && !values.password) delete payload.password;
      return apiJson<Mailbox>(
        editing ? `/api/v1/mailboxes/${editing.id}` : "/api/v1/mailboxes",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: async (mailbox) => {
      await queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
      setDialogOpen(false);
      form.reset(defaults);
      setEditing(undefined);
      if (mailbox.auth_mode === "oauth") {
        setOauthMailbox(mailbox);
        setDiagnostic(undefined);
      } else {
        setDiagnostic({
          mailbox,
          checks: [],
          message: t("mailboxes.form.savedTesting"),
        });
        // Nobody should have to ask for the test: it is the point of connecting.
        test.mutate(mailbox);
      }
    },
  });
  const test = useMutation({
    mutationFn: async (mailbox: Mailbox) => {
      const result = await apiJson<{ message: string; checks: Diagnostic[] }>(
        `/api/v1/mailboxes/${mailbox.id}/test`,
        { method: "POST" },
      );
      return { mailbox, message: result.message, checks: result.checks ?? [] };
    },
    onSuccess: async (result) => {
      setDiagnostic(result);
      await queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
    },
  });
  const sync = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/mailboxes/${id}/sync`, { method: "POST" }),
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
  });
  const oauthStart = useMutation({
    mutationFn: async ({
      mailbox,
      simulated,
    }: {
      mailbox: Mailbox;
      simulated: boolean;
    }) => {
      const provider =
        mailbox.provider === "gmail" || mailbox.provider === "google_workspace"
          ? "gmail"
          : "microsoft";
      if (simulated) {
        return apiJson<unknown>(
          `/api/v1/oauth/${provider}/simulate/${mailbox.id}`,
          { method: "POST" },
        );
      }
      const result = await apiJson<{ authorization_url: string }>(
        `/api/v1/oauth/${provider}/authorize/${mailbox.id}`,
        { method: "POST" },
      );
      window.location.assign(result.authorization_url);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
      setOauthMailbox(undefined);
    },
  });
  const oauthDisconnect = useMutation({
    mutationFn: (mailbox: Mailbox) =>
      apiJson<void>(`/api/v1/oauth/${mailbox.id}`, { method: "DELETE" }),
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
  });

  function openCreate() {
    setEditing(undefined);
    save.reset();
    form.clearErrors();
    form.reset(defaults);
    setShowAdvanced(false);
    setDetectionMessage("");
    setChooserOpen(false);
    setRecognised(false);
    setManualChoice(false);
    setConnectionMethod("password");
    setDialogOpen(true);
  }

  // « Connecter une boîte » of the getting-started guide lands with the dialog open.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("new") !== "1") return;
    window.history.replaceState(null, "", "/mailboxes");
    openCreate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openEdit(mailbox: Mailbox) {
    setEditing(mailbox);
    save.reset();
    form.clearErrors();
    form.reset({
      provider: mailbox.provider || "custom",
      name: mailbox.name,
      email_address: mailbox.email_address,
      host: mailbox.host,
      port: mailbox.port,
      smtp_host: mailbox.smtp_host || "",
      smtp_port: mailbox.smtp_port,
      smtp_security: mailbox.smtp_security || "auto",
      username: mailbox.username,
      password: "",
      use_tls: mailbox.use_tls,
      sync_enabled: mailbox.sync_enabled ?? true,
      auto_reply_enabled: mailbox.auto_reply_enabled,
      case_type_id: mailbox.case_type_id || "",
    });
    setShowAdvanced(
      mailbox.provider === "custom" || mailbox.provider === "imap",
    );
    setDetectionMessage("");
    setChooserOpen(false);
    setRecognised(true);
    setManualChoice(true);
    setConnectionMethod(mailbox.auth_mode === "oauth" ? "oauth" : "password");
    setDialogOpen(true);
  }

  function applyProvider(provider: ProviderPreset) {
    setManualChoice(true);
    setChooserOpen(false);
    fillFrom(provider, "");
  }

  // Send-only boxes are not expected to connect: they stay out of the ratio.
  const sendOnlyCount = mailboxes.data?.filter(isSendOnly).length ?? 0;
  const collected = mailboxes.data?.filter((item) => !isSendOnly(item)) ?? [];
  const connectedCount = collected.filter((item) =>
    item.status.startsWith("connected"),
  ).length;

  const oauthPreset = providers.data?.find(
    (provider) => provider.id === oauthMailbox?.provider,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("mailboxes.eyebrow")}
        title={t("mailboxes.title")}
        description={t("mailboxes.description")}
        actions={
          <Button onClick={openCreate}>
            <Plus className="size-4" />
            {t("mailboxes.connect")}
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>{t("mailboxes.stats.configured")}</CardDescription>
            <CardTitle className="text-3xl">
              {mailboxes.data?.length ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>{t("mailboxes.stats.collected")}</CardDescription>
            {!mailboxes.data ? (
              <CardTitle className="text-3xl">—</CardTitle>
            ) : collected.length ? (
              <CardTitle className="text-3xl">
                {connectedCount} / {collected.length}
              </CardTitle>
            ) : (
              <CardTitle className="text-xl">
                {t("mailboxes.stats.noneYet")}
              </CardTitle>
            )}
          </CardHeader>
          {mailboxes.data && (
            <CardContent className="text-xs text-muted-foreground">
              {collected.length
                ? `${t("counts.mailboxes.connected", { connected: connectedCount, total: collected.length })} `
                : sendOnlyCount > 0
                  ? ""
                  : t("mailboxes.stats.connectFirst")}
              {sendOnlyCount > 0 &&
                t("counts.mailboxes.sendOnly", { count: sendOnlyCount })}
            </CardContent>
          )}
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>{t("mailboxes.stats.frequency")}</CardDescription>
            <CardTitle className="text-xl">
              {t("mailboxes.stats.everyFiveMinutes")}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {mailboxes.error && (
        <Alert variant="destructive">
          <AlertDescription>{mailboxes.error.message}</AlertDescription>
        </Alert>
      )}
      {sync.isSuccess && (
        <Alert>
          <CheckCircle2 className="size-4" />
          <AlertTitle>{t("mailboxes.syncRequested.title")}</AlertTitle>
          <AlertDescription>
            {t("mailboxes.syncRequested.description")}
          </AlertDescription>
        </Alert>
      )}
      {sync.error && (
        <Alert variant="destructive">
          <AlertDescription>{sync.error.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("mailboxes.list.title")}</CardTitle>
          <CardDescription>{t("mailboxes.list.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          {mailboxes.isPending ? (
            <div className="space-y-3">
              {[0, 1].map((item) => (
                <Skeleton key={item} className="h-20 rounded-xl" />
              ))}
            </div>
          ) : mailboxes.data?.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("mailboxes.list.columns.mailbox")}</TableHead>
                    <TableHead>{t("mailboxes.list.columns.servers")}</TableHead>
                    <TableHead>
                      {t("mailboxes.list.columns.caseType")}
                    </TableHead>
                    <TableHead>{t("mailboxes.list.columns.state")}</TableHead>
                    <TableHead className="text-right">
                      {t("common.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mailboxes.data.map((mailbox) => (
                    <TableRow key={mailbox.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <ProviderLogo
                            provider={mailbox.provider}
                            label={mailbox.name}
                            className="size-9 rounded-lg"
                          />
                          <div>
                            <p className="font-medium">{mailbox.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {mailbox.email_address}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <p>
                          IMAP {mailbox.host}:{mailbox.port}
                        </p>
                        <p>
                          SMTP {mailbox.smtp_host || mailbox.host}:
                          {mailbox.smtp_port}
                          {" · "}
                          {mailbox.smtp_security === "plain"
                            ? t("mailboxes.list.smtpSecurity.plain")
                            : mailbox.smtp_security === "starttls"
                              ? t("mailboxes.list.smtpSecurity.starttls")
                              : mailbox.smtp_security === "ssl"
                                ? t("mailboxes.list.smtpSecurity.ssl")
                                : t("mailboxes.list.smtpSecurity.auto")}
                        </p>
                      </TableCell>
                      <TableCell>
                        {caseTypes.data?.find(
                          (item) => item.id === mailbox.case_type_id,
                        )?.name || t("mailboxes.list.noCaseType")}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1.5">
                          {isSendOnly(mailbox) && (
                            <Badge variant="outline">
                              {t("mailboxes.list.sendOnlyDemo")}
                            </Badge>
                          )}
                          {/* "À tester" would read as a pending fault here. */}
                          {!(
                            isSendOnly(mailbox) && mailbox.status === "pending"
                          ) && (
                            <Badge
                              variant={
                                mailbox.status.startsWith("connected")
                                  ? "default"
                                  : mailbox.status === "failed"
                                    ? "destructive"
                                    : "secondary"
                              }
                            >
                              {mailboxStatusLabel(t, mailbox.status)}
                            </Badge>
                          )}
                          {!mailbox.sync_enabled && !isSendOnly(mailbox) && (
                            <Badge variant="secondary">
                              {t("mailboxes.list.syncPaused")}
                            </Badge>
                          )}
                          {mailbox.auth_mode === "oauth" && (
                            <Badge variant="outline">
                              {mailbox.status === "connected_simulated"
                                ? t("mailboxes.list.noProviderCall")
                                : t("mailboxes.list.secureOauth")}
                            </Badge>
                          )}
                          {isSendOnly(mailbox) && !mailbox.last_sync_at ? (
                            <p className="text-xs text-muted-foreground">
                              {t("mailboxes.list.sendOnlyNote")}
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {mailbox.last_sync_at
                                ? t("mailboxes.list.lastSync", {
                                    date: new Date(
                                      mailbox.last_sync_at,
                                    ).toLocaleString(locale),
                                    uid: String(
                                      mailbox.last_uid_processed ?? "—",
                                    ),
                                  })
                                : t("mailboxes.list.neverSynced", {
                                    uid: String(
                                      mailbox.last_uid_processed ?? "—",
                                    ),
                                  })}
                            </p>
                          )}
                          {mailbox.last_sync_duration_ms !== undefined && (
                            <p className="text-xs text-muted-foreground">
                              {t("counts.mailboxes.messages", {
                                count: mailbox.last_sync_message_count ?? 0,
                              })}{" "}
                              · {Math.round(mailbox.last_sync_duration_ms)} ms
                            </p>
                          )}
                          {mailbox.last_sync_error && (
                            <p className="max-w-xs text-xs text-destructive">
                              {mailbox.last_sync_error}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          {mailbox.auth_mode === "oauth" &&
                            !mailbox.status.startsWith("connected") && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setOauthMailbox(mailbox)}
                              >
                                <KeyRound className="size-4" />
                                {t("mailboxes.list.reconnect")}
                              </Button>
                            )}
                          {mailbox.auth_mode === "oauth" &&
                            mailbox.status.startsWith("connected") && (
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={t("mailboxes.list.revokeOauth", {
                                  name: mailbox.name,
                                })}
                                disabled={oauthDisconnect.isPending}
                                onClick={() => oauthDisconnect.mutate(mailbox)}
                              >
                                <Link2Off className="size-4" />
                              </Button>
                            )}
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t("mailboxes.list.editMailbox", {
                              name: mailbox.name,
                            })}
                            onClick={() => openEdit(mailbox)}
                            title={t("common.edit")}
                          >
                            <Pencil className="size-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={test.isPending}
                            onClick={() => test.mutate(mailbox)}
                          >
                            <ShieldCheck className="size-4" />
                            {t("common.test")}
                          </Button>
                          {!isSendOnly(mailbox) && (
                            <Button
                              size="sm"
                              disabled={sync.isPending}
                              onClick={() => sync.mutate(mailbox.id)}
                            >
                              <RefreshCw
                                className={`size-4 ${sync.isPending ? "animate-spin" : ""}`}
                              />
                              {t("mailboxes.list.sync")}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 py-12 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl bg-muted">
                <Server className="size-6 text-muted-foreground" />
              </div>
              <div>
                <p className="font-medium">{t("mailboxes.list.emptyTitle")}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("mailboxes.list.emptyDescription")}
                </p>
              </div>
              <Button onClick={openCreate}>
                <Plus className="size-4" />
                {t("mailboxes.list.connectFirst")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <IgnoredEmailsCard />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto">
          <form
            onSubmit={form.handleSubmit((values) => save.mutate(values))}
            className="space-y-5"
          >
            <DialogHeader>
              <DialogTitle>
                {editing
                  ? t("mailboxes.form.editTitle")
                  : t("mailboxes.form.createTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("mailboxes.form.description")}
              </DialogDescription>
            </DialogHeader>
            <input type="hidden" {...form.register("provider")} />
            <Field
              label={t("mailboxes.form.email")}
              error={form.formState.errors.email_address?.message}
            >
              <Input
                type="email"
                autoFocus={!editing}
                placeholder={t("mailboxes.form.emailPlaceholder")}
                {...form.register("email_address")}
              />
            </Field>

            {recognised && selectedProvider ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-sm"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 text-success" />
                  {t.rich("mailboxes.form.service", {
                    provider: () => (
                      <>
                        <ProviderLogo
                          provider={selectedProvider.id}
                          label={selectedProvider.label}
                          className="size-6"
                        />
                        <strong>{selectedProvider.label}</strong>
                      </>
                    ),
                  })}
                  {detectionMessage && (
                    <span className="text-xs text-muted-foreground">
                      {detectionMessage}
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setChooserOpen((value) => !value)}
                >
                  {t("mailboxes.form.wrongService")}
                </Button>
              </div>
            ) : (
              emailAddress.includes("@") &&
              !detecting && (
                <p className="text-sm text-muted-foreground">
                  {t("mailboxes.form.notRecognised")}
                </p>
              )
            )}

            {(chooserOpen ||
              (!recognised && emailAddress.includes("@") && !detecting)) && (
              <section className="space-y-2">
                <Label>{t("mailboxes.form.whichService")}</Label>
                {providers.isPending ? (
                  <Skeleton className="h-20 rounded-xl" />
                ) : (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {providers.data?.map((provider) => (
                      <button
                        type="button"
                        key={provider.id}
                        aria-label={t("mailboxes.form.chooseProvider", {
                          provider: provider.label,
                        })}
                        aria-pressed={selectedProviderId === provider.id}
                        onClick={() => applyProvider(provider)}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium transition-all ${
                          selectedProviderId === provider.id && recognised
                            ? "border-primary bg-primary/8 ring-2 ring-primary/15"
                            : "bg-background/70 hover:border-primary/40 hover:bg-accent/40"
                        }`}
                      >
                        <ProviderLogo
                          provider={provider.id}
                          label={
                            provider.id === "custom" ? "…" : provider.label
                          }
                          className="size-6"
                        />
                        {provider.id === "custom"
                          ? t("mailboxes.form.otherService")
                          : provider.label}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            {recognised && selectedProvider && (
              <>
                {(selectedProvider.oauth_ready ||
                  selectedProvider.oauth_demo) && (
                  <div className="space-y-2">
                    <Label htmlFor="connection-method">
                      {t("mailboxes.form.connectionMethod")}
                    </Label>
                    <NativeSelect
                      id="connection-method"
                      value={connectionMethod}
                      onChange={(event) =>
                        setConnectionMethod(
                          event.target.value as "password" | "oauth",
                        )
                      }
                    >
                      <option value="oauth">
                        {selectedProvider.oauth_ready
                          ? t("mailboxes.form.oauthOption", {
                              provider: oauthCompany(
                                selectedProvider.oauth_provider,
                              ),
                            })
                          : t("mailboxes.form.simulatedOption")}
                      </option>
                      <option value="password">
                        {t("mailboxes.form.mailboxPassword")}
                      </option>
                    </NativeSelect>
                  </div>
                )}

                {connectionMethod === "oauth" ? (
                  <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
                    {t("mailboxes.form.oauthNote")}
                  </div>
                ) : selectedProviderId === "mailpit" ? (
                  <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
                    {t("mailboxes.form.mailpitNote")}
                  </div>
                ) : (
                  <>
                    {selectedProvider.notice && (
                      <Alert>
                        <CircleAlert className="size-4" />
                        <AlertTitle>
                          {t("mailboxes.form.goodToKnow")}
                        </AlertTitle>
                        <AlertDescription>
                          {selectedProvider.notice}
                          {selectedProvider.oauth_provider &&
                            !selectedProvider.oauth_ready && (
                              <a
                                className="mt-1 block font-medium underline"
                                href="/settings#connexions"
                              >
                                {t("mailboxes.form.prepareOauth", {
                                  provider: oauthCompany(
                                    selectedProvider.oauth_provider,
                                  ),
                                })}
                              </a>
                            )}
                        </AlertDescription>
                      </Alert>
                    )}
                    {selectedProvider.setup_steps.length > 0 && !editing && (
                      <div className="rounded-xl border bg-primary/5 p-4">
                        <p className="text-sm font-medium">
                          {selectedProvider.setup_steps.length > 1
                            ? t("mailboxes.form.beforeContinuing")
                            : t("mailboxes.form.whatYouNeed")}
                        </p>
                        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                          {selectedProvider.setup_steps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ol>
                        {selectedProvider.setup_url && (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="mt-3"
                          >
                            <a
                              href={selectedProvider.setup_url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {selectedProvider.requires_app_password
                                ? t("mailboxes.form.createAppPassword")
                                : t("mailboxes.form.openProviderPage")}
                              <ExternalLink />
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                    <Field
                      label={
                        selectedProvider.requires_app_password
                          ? editing
                            ? t("mailboxes.form.appPasswordKeep")
                            : t("mailboxes.form.appPassword")
                          : editing
                            ? t("mailboxes.form.mailboxPasswordKeep")
                            : t("mailboxes.form.mailboxPassword")
                      }
                    >
                      <Input
                        type="password"
                        autoComplete="new-password"
                        {...form.register("password")}
                      />
                    </Field>
                  </>
                )}

                <div className="space-y-2">
                  <Label htmlFor="mailbox-case-type">
                    {t("mailboxes.form.caseType")}
                  </Label>
                  <NativeSelect
                    id="mailbox-case-type"
                    {...form.register("case_type_id")}
                  >
                    <option value="">{t("mailboxes.form.noCaseType")}</option>
                    {caseTypes.data?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>

                <details
                  className="rounded-xl border bg-muted/30 p-3"
                  open={showAdvanced}
                  onToggle={(event) =>
                    setShowAdvanced(event.currentTarget.open)
                  }
                >
                  <summary className="cursor-pointer text-sm font-medium">
                    {t("mailboxes.form.advanced")}
                    {selectedProviderId !== "custom" && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        IMAP {form.watch("host")}:{form.watch("port")} · SMTP{" "}
                        {form.watch("smtp_host")}:{form.watch("smtp_port")}
                      </span>
                    )}
                  </summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field
                      label={t("mailboxes.form.displayName")}
                      error={form.formState.errors.name?.message}
                    >
                      <Input
                        placeholder={t("mailboxes.form.displayNamePlaceholder")}
                        {...form.register("name")}
                      />
                    </Field>
                    {selectedProviderId !== "mailpit" &&
                      connectionMethod === "password" && (
                        <Field
                          label={t("mailboxes.form.username")}
                          error={form.formState.errors.username?.message}
                        >
                          <Input
                            autoComplete="username"
                            placeholder={t(
                              "mailboxes.form.usernamePlaceholder",
                            )}
                            {...form.register("username")}
                          />
                        </Field>
                      )}
                    <Field
                      label={t("mailboxes.form.imapHost")}
                      error={form.formState.errors.host?.message}
                    >
                      <Input {...form.register("host")} />
                    </Field>
                    <Field
                      label={t("mailboxes.form.imapPort")}
                      error={form.formState.errors.port?.message}
                    >
                      <Input type="number" {...form.register("port")} />
                    </Field>
                    <Field
                      label={t("mailboxes.form.smtpHost")}
                      error={form.formState.errors.smtp_host?.message}
                    >
                      <Input {...form.register("smtp_host")} />
                    </Field>
                    <Field
                      label={t("mailboxes.form.smtpPort")}
                      error={form.formState.errors.smtp_port?.message}
                    >
                      <Input type="number" {...form.register("smtp_port")} />
                    </Field>
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="smtp-security">
                        {t("mailboxes.form.smtpSecurity")}
                      </Label>
                      <NativeSelect
                        id="smtp-security"
                        {...form.register("smtp_security")}
                      >
                        <option value="auto">
                          {t("mailboxes.form.smtpSecurityOptions.auto")}
                        </option>
                        <option value="ssl">
                          {t("mailboxes.form.smtpSecurityOptions.ssl")}
                        </option>
                        <option value="starttls">
                          {t("mailboxes.form.smtpSecurityOptions.starttls")}
                        </option>
                        <option value="plain">
                          {t("mailboxes.form.smtpSecurityOptions.plain")}
                        </option>
                      </NativeSelect>
                    </div>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("use_tls")}
                      />
                      {t("mailboxes.form.imapTls")}
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("sync_enabled")}
                      />
                      {t("mailboxes.form.syncEnabled")}
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("auto_reply_enabled")}
                      />
                      {t("mailboxes.form.autoReply")}
                    </label>
                  </div>
                </details>
              </>
            )}

            {save.error && (
              <Alert variant="destructive">
                <AlertDescription>{save.error.message}</AlertDescription>
              </Alert>
            )}
            {Object.keys(form.formState.errors).length > 0 && !showAdvanced && (
              <p className="text-sm text-destructive">
                {t("mailboxes.form.incomplete")}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={save.isPending || !recognised}>
                {save.isPending
                  ? t("mailboxes.form.saving")
                  : connectionMethod === "oauth"
                    ? t("mailboxes.form.saveAndAuthorise")
                    : t("mailboxes.form.saveAndTest")}
                <Play className="size-4" />
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(oauthMailbox)}
        onOpenChange={(open) => !open && setOauthMailbox(undefined)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("mailboxes.oauth.title")}</DialogTitle>
            <DialogDescription>
              {t("mailboxes.oauth.description", {
                email: oauthMailbox?.email_address ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <Alert>
            <ShieldCheck className="size-4" />
            <AlertTitle>{t("mailboxes.oauth.consentTitle")}</AlertTitle>
            <AlertDescription>
              {t("mailboxes.oauth.consentDescription")}
            </AlertDescription>
          </Alert>
          {oauthPreset && !oauthPreset.oauth_ready && (
            <Alert variant="destructive">
              <AlertTitle>{t("mailboxes.oauth.notReadyTitle")}</AlertTitle>
              <AlertDescription>
                {t.rich("mailboxes.oauth.notReadyDescription", {
                  provider: oauthCompany(oauthPreset.oauth_provider),
                  link: (chunks) => (
                    <a
                      className="font-medium underline"
                      href="/settings#connexions"
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </AlertDescription>
            </Alert>
          )}
          {oauthStart.error && (
            <Alert variant="destructive">
              <AlertDescription>{oauthStart.error.message}</AlertDescription>
            </Alert>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {oauthPreset?.oauth_demo ? (
              <Button
                variant="outline"
                disabled={oauthStart.isPending}
                onClick={() =>
                  oauthMailbox &&
                  oauthStart.mutate({ mailbox: oauthMailbox, simulated: true })
                }
              >
                {t("mailboxes.oauth.demo")}
              </Button>
            ) : (
              <span />
            )}
            {oauthPreset && !oauthPreset.oauth_ready ? (
              <Button
                variant="outline"
                onClick={() => {
                  const mailbox = oauthMailbox;
                  setOauthMailbox(undefined);
                  if (mailbox) openEdit(mailbox);
                }}
              >
                <Pencil className="size-4" />
                {t("mailboxes.oauth.usePassword")}
              </Button>
            ) : (
              <Button
                disabled={oauthStart.isPending}
                onClick={() =>
                  oauthMailbox &&
                  oauthStart.mutate({ mailbox: oauthMailbox, simulated: false })
                }
              >
                <KeyRound className="size-4" />
                {t("mailboxes.oauth.continue")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(diagnostic)}
        onOpenChange={(open) => !open && setDiagnostic(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("mailboxes.diagnostic.title")}</DialogTitle>
            <DialogDescription>
              {t("mailboxes.diagnostic.description", {
                name: diagnostic?.mailbox.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          {test.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-16 rounded-xl" />
              <Skeleton className="h-16 rounded-xl" />
            </div>
          ) : diagnostic?.checks.length ? (
            <div className="space-y-3">
              {diagnostic.checks.map((check) => (
                <div
                  key={check.service}
                  className="flex gap-3 rounded-xl border p-4"
                >
                  {check.ok ? (
                    <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
                  ) : (
                    <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
                  )}
                  <div>
                    <p className="font-medium">{check.service}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {check.message}
                    </p>
                    {check.suggestion && (
                      <p className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-foreground">
                        {t.rich("mailboxes.diagnostic.suggestion", {
                          strong: (chunks) => <strong>{chunks}</strong>,
                          suggestion: check.suggestion,
                        })}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Alert>
              <AlertDescription>{diagnostic?.message}</AlertDescription>
            </Alert>
          )}
          {test.error && (
            <Alert variant="destructive">
              <AlertDescription>{test.error.message}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            {diagnostic && (
              <>
                <Button
                  variant="outline"
                  onClick={() => openEdit(diagnostic.mailbox)}
                >
                  <Pencil className="size-4" />
                  {t("mailboxes.diagnostic.editSettings")}
                </Button>
                <Button
                  disabled={test.isPending}
                  onClick={() => test.mutate(diagnostic.mailbox)}
                >
                  <ShieldCheck className="size-4" />
                  {t("mailboxes.diagnostic.retest")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      {/* The control sits inside its label, so assistive tools announce it by name. */}
      <Label className="flex flex-col items-stretch gap-2">
        <span>{label}</span>
        {children}
      </Label>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
