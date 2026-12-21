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
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { IgnoredEmailsCard } from "@/components/mailboxes/ignored-emails-card";
import { ProviderLogo } from "@/components/provider-logo";
import { plural } from "@/lib/case-groups";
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

const schema = z.object({
  provider: z.string().min(2),
  name: z.string().trim(),
  email_address: z.string().trim().email("L’adresse e-mail n’est pas valide."),
  host: z.string().trim().min(3, "Indiquez le serveur IMAP."),
  port: z.coerce.number<number>().int().min(1).max(65535),
  smtp_host: z.string().trim().min(3, "Indiquez le serveur SMTP."),
  smtp_port: z.coerce.number<number>().int().min(1).max(65535),
  smtp_security: z.enum(["auto", "ssl", "starttls", "plain"]),
  username: z.string().trim(),
  password: z.string(),
  use_tls: z.boolean(),
  sync_enabled: z.boolean(),
  auto_reply_enabled: z.boolean(),
  case_type_id: z.string(),
});
type FormValues = z.infer<typeof schema>;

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

function statusLabel(status: string) {
  if (status === "connected_simulated") return "OAuth de démonstration";
  if (status === "connected") return "Connectée";
  if (status === "failed") return "À corriger";
  if (status === "syncing") return "Synchronisation";
  return "À tester";
}

export default function MailboxesPage() {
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
      fillFrom(known, "Reconnu à partir de l’adresse.");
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
          fillFrom(found.provider, `Reconnu d’après le domaine ${domain}.`);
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
        throw new Error("Le mot de passe est requis pour une nouvelle boîte.");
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
          message: "Boîte enregistrée. Test de la connexion…",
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
        eyebrow="Connexions"
        title="Boîtes e-mail"
        description="Connectez une boîte IMAP/SMTP, vérifiez chaque service puis lancez la première synchronisation."
        actions={
          <Button onClick={openCreate}>
            <Plus className="size-4" />
            Connecter une boîte
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>Boîtes configurées</CardDescription>
            <CardTitle className="text-3xl">
              {mailboxes.data?.length ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>Boîtes relevées</CardDescription>
            {!mailboxes.data ? (
              <CardTitle className="text-3xl">—</CardTitle>
            ) : collected.length ? (
              <CardTitle className="text-3xl">
                {connectedCount} / {collected.length}
              </CardTitle>
            ) : (
              <CardTitle className="text-xl">Aucune pour l’instant</CardTitle>
            )}
          </CardHeader>
          {mailboxes.data && (
            <CardContent className="text-xs text-muted-foreground">
              {collected.length
                ? `${connectedCount < 2 ? "connectée" : "connectées"} sur ${plural(collected.length, "boîte à relever", "boîtes à relever")}. `
                : sendOnlyCount > 0
                  ? ""
                  : "Connectez une boîte pour recevoir vos premiers dossiers."}
              {sendOnlyCount > 0 &&
                `${plural(sendOnlyCount, "boîte sert", "boîtes servent")} uniquement aux envois : MailPilot n’y relève aucun message.`}
            </CardContent>
          )}
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardDescription>Fréquence automatique</CardDescription>
            <CardTitle className="text-xl">Toutes les 5 minutes</CardTitle>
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
          <AlertTitle>Synchronisation demandée</AlertTitle>
          <AlertDescription>
            Le worker va récupérer les nouveaux messages sans dupliquer ceux
            déjà traités.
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
          <CardTitle>Connexions configurées</CardTitle>
          <CardDescription>
            Les mots de passe sont chiffrés et ne sont jamais réaffichés.
          </CardDescription>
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
                    <TableHead>Boîte</TableHead>
                    <TableHead>Serveurs</TableHead>
                    <TableHead>Type de dossier</TableHead>
                    <TableHead>État</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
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
                            ? "local sans TLS"
                            : mailbox.smtp_security === "starttls"
                              ? "STARTTLS"
                              : mailbox.smtp_security === "ssl"
                                ? "SSL/TLS"
                                : "automatique"}
                        </p>
                      </TableCell>
                      <TableCell>
                        {caseTypes.data?.find(
                          (item) => item.id === mailbox.case_type_id,
                        )?.name || "Non associé"}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1.5">
                          {isSendOnly(mailbox) && (
                            <Badge variant="outline">
                              Envoi seul · démonstration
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
                              {statusLabel(mailbox.status)}
                            </Badge>
                          )}
                          {!mailbox.sync_enabled && !isSendOnly(mailbox) && (
                            <Badge variant="secondary">
                              Synchronisation en pause
                            </Badge>
                          )}
                          {mailbox.auth_mode === "oauth" && (
                            <Badge variant="outline">
                              {mailbox.status === "connected_simulated"
                                ? "Aucun appel fournisseur"
                                : "OAuth sécurisé"}
                            </Badge>
                          )}
                          {isSendOnly(mailbox) && !mailbox.last_sync_at ? (
                            <p className="text-xs text-muted-foreground">
                              Aucun message relevé : cette boîte sert aux
                              envois.
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {mailbox.last_sync_at
                                ? new Date(mailbox.last_sync_at).toLocaleString(
                                    "fr-FR",
                                  )
                                : "Jamais synchronisée"}
                              {" · UID "}
                              {mailbox.last_uid_processed ?? "—"}
                            </p>
                          )}
                          {mailbox.last_sync_duration_ms !== undefined && (
                            <p className="text-xs text-muted-foreground">
                              {plural(
                                mailbox.last_sync_message_count ?? 0,
                                "message",
                                "messages",
                              )}{" "}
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
                                Reconnecter
                              </Button>
                            )}
                          {mailbox.auth_mode === "oauth" &&
                            mailbox.status.startsWith("connected") && (
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={`Révoquer OAuth ${mailbox.name}`}
                                disabled={oauthDisconnect.isPending}
                                onClick={() => oauthDisconnect.mutate(mailbox)}
                              >
                                <Link2Off className="size-4" />
                              </Button>
                            )}
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Modifier ${mailbox.name}`}
                            onClick={() => openEdit(mailbox)}
                            title="Modifier"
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
                            Tester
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
                              Synchroniser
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
                <p className="font-medium">Aucune boîte configurée</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  L’assistant vous guide sans jargon technique inutile.
                </p>
              </div>
              <Button onClick={openCreate}>
                <Plus className="size-4" />
                Connecter la première boîte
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
                {editing ? "Modifier la boîte" : "Connecter une boîte e-mail"}
              </DialogTitle>
              <DialogDescription>
                Indiquez l’adresse : MailPilot reconnaît le service et remplit
                les réglages techniques. La connexion est testée dès
                l’enregistrement.
              </DialogDescription>
            </DialogHeader>
            <input type="hidden" {...form.register("provider")} />
            <Field
              label="Adresse e-mail de la boîte"
              error={form.formState.errors.email_address?.message}
            >
              <Input
                type="email"
                autoFocus={!editing}
                placeholder="facturation@entreprise.fr"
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
                  Service :{" "}
                  <ProviderLogo
                    provider={selectedProvider.id}
                    label={selectedProvider.label}
                    className="size-6"
                  />
                  <strong>{selectedProvider.label}</strong>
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
                  Ce n’est pas le bon service
                </Button>
              </div>
            ) : (
              emailAddress.includes("@") &&
              !detecting && (
                <p className="text-sm text-muted-foreground">
                  MailPilot n’a pas reconnu ce service : choisissez-le
                  ci-dessous.
                </p>
              )
            )}

            {(chooserOpen ||
              (!recognised && emailAddress.includes("@") && !detecting)) && (
              <section className="space-y-2">
                <Label>Quel service héberge cette boîte ?</Label>
                {providers.isPending ? (
                  <Skeleton className="h-20 rounded-xl" />
                ) : (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {providers.data?.map((provider) => (
                      <button
                        type="button"
                        key={provider.id}
                        aria-label={`Choisir ${provider.label}`}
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
                          ? "Autre service"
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
                      Méthode de connexion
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
                          ? `Se connecter avec ${selectedProvider.oauth_provider === "gmail" ? "Google" : "Microsoft"} — sans mot de passe`
                          : "Connexion simulée — développement uniquement"}
                      </option>
                      <option value="password">Mot de passe de la boîte</option>
                    </NativeSelect>
                  </div>
                )}

                {connectionMethod === "oauth" ? (
                  <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
                    Aucun mot de passe à saisir : après l’enregistrement, vous
                    autoriserez MailPilot sur la page officielle du fournisseur.
                  </div>
                ) : selectedProviderId === "mailpit" ? (
                  <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm text-success">
                    Mailpit local ne demande ni identifiant ni mot de passe.
                  </div>
                ) : (
                  <>
                    {selectedProvider.notice && (
                      <Alert>
                        <CircleAlert className="size-4" />
                        <AlertTitle>À savoir</AlertTitle>
                        <AlertDescription>
                          {selectedProvider.notice}
                          {selectedProvider.oauth_provider &&
                            !selectedProvider.oauth_ready && (
                              <a
                                className="mt-1 block font-medium underline"
                                href="/settings#connexions"
                              >
                                Préparer la connexion{" "}
                                {selectedProvider.oauth_provider === "gmail"
                                  ? "Google"
                                  : "Microsoft"}
                              </a>
                            )}
                        </AlertDescription>
                      </Alert>
                    )}
                    {selectedProvider.setup_steps.length > 0 && !editing && (
                      <div className="rounded-xl border bg-primary/5 p-4">
                        <p className="text-sm font-medium">
                          {selectedProvider.setup_steps.length > 1
                            ? "Avant de continuer"
                            : "Ce qu’il vous faut"}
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
                                ? "Créer le mot de passe d’application"
                                : "Ouvrir la page du fournisseur"}
                              <ExternalLink />
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                    <Field
                      label={`${selectedProvider.requires_app_password ? "Mot de passe d’application" : "Mot de passe de la boîte"}${editing ? " (laisser vide pour conserver)" : ""}`}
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
                    Les e-mails de cette boîte créent des dossiers de type
                  </Label>
                  <NativeSelect
                    id="mailbox-case-type"
                    {...form.register("case_type_id")}
                  >
                    <option value="">Aucun pour l’instant</option>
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
                    Réglages avancés
                    {selectedProviderId !== "custom" && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        IMAP {form.watch("host")}:{form.watch("port")} · SMTP{" "}
                        {form.watch("smtp_host")}:{form.watch("smtp_port")}
                      </span>
                    )}
                  </summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Nom affiché dans MailPilot"
                      error={form.formState.errors.name?.message}
                    >
                      <Input
                        placeholder="Ex. Facturation"
                        {...form.register("name")}
                      />
                    </Field>
                    {selectedProviderId !== "mailpit" &&
                      connectionMethod === "password" && (
                        <Field
                          label="Identifiant de connexion"
                          error={form.formState.errors.username?.message}
                        >
                          <Input
                            autoComplete="username"
                            placeholder="L’adresse e-mail, le plus souvent"
                            {...form.register("username")}
                          />
                        </Field>
                      )}
                    <Field
                      label="Serveur IMAP"
                      error={form.formState.errors.host?.message}
                    >
                      <Input {...form.register("host")} />
                    </Field>
                    <Field
                      label="Port IMAP"
                      error={form.formState.errors.port?.message}
                    >
                      <Input type="number" {...form.register("port")} />
                    </Field>
                    <Field
                      label="Serveur SMTP"
                      error={form.formState.errors.smtp_host?.message}
                    >
                      <Input {...form.register("smtp_host")} />
                    </Field>
                    <Field
                      label="Port SMTP"
                      error={form.formState.errors.smtp_port?.message}
                    >
                      <Input type="number" {...form.register("smtp_port")} />
                    </Field>
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="smtp-security">Sécurité SMTP</Label>
                      <NativeSelect
                        id="smtp-security"
                        {...form.register("smtp_security")}
                      >
                        <option value="auto">Détection automatique</option>
                        <option value="ssl">SSL/TLS direct — port 465</option>
                        <option value="starttls">STARTTLS — port 587</option>
                        <option value="plain">
                          Sans TLS ni authentification — local uniquement
                        </option>
                      </NativeSelect>
                    </div>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("use_tls")}
                      />
                      Connexion IMAP sécurisée
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("sync_enabled")}
                      />
                      Relever la boîte automatiquement
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        {...form.register("auto_reply_enabled")}
                      />
                      Autoriser MailPilot à répondre depuis cette boîte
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
                Un réglage est incomplet : ouvrez « Réglages avancés ».
              </p>
            )}
            <DialogFooter>
              <Button type="submit" disabled={save.isPending || !recognised}>
                {save.isPending
                  ? "Enregistrement…"
                  : connectionMethod === "oauth"
                    ? "Enregistrer et autoriser"
                    : "Enregistrer et tester la connexion"}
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
            <DialogTitle>Autoriser la boîte avec OAuth</DialogTitle>
            <DialogDescription>
              {oauthMailbox?.email_address} — lecture des nouveaux messages et
              envoi des réponses uniquement.
            </DialogDescription>
          </DialogHeader>
          <Alert>
            <ShieldCheck className="size-4" />
            <AlertTitle>Consentement contrôlé</AlertTitle>
            <AlertDescription>
              Vous pourrez révoquer cet accès à tout moment. Les jetons sont
              chiffrés et ne sont jamais affichés ni journalisés.
            </AlertDescription>
          </Alert>
          {oauthPreset && !oauthPreset.oauth_ready && (
            <Alert variant="destructive">
              <AlertTitle>
                Connexion non activée sur cette installation
              </AlertTitle>
              <AlertDescription>
                La connexion{" "}
                {oauthPreset.oauth_provider === "gmail"
                  ? "Google"
                  : "Microsoft"}{" "}
                doit d’abord être préparée, une fois, dans{" "}
                <a
                  className="font-medium underline"
                  href="/settings#connexions"
                >
                  Paramètres
                </a>
                . En attendant, modifiez la boîte pour utiliser son mot de
                passe.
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
                Connexion de démonstration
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
                Utiliser un mot de passe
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
                Continuer chez le fournisseur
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
            <DialogTitle>Diagnostic de connexion</DialogTitle>
            <DialogDescription>
              {diagnostic?.mailbox.name} — chaque service est contrôlé
              séparément pour vous indiquer précisément quoi corriger.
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
                        <strong>À essayer :</strong> {check.suggestion}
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
                  Modifier les réglages
                </Button>
                <Button
                  disabled={test.isPending}
                  onClick={() => test.mutate(diagnostic.mailbox)}
                >
                  <ShieldCheck className="size-4" />
                  Relancer le test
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
