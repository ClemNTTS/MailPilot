"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";

import { useTranslations } from "use-intl";
import { api } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { IgnoredEmailsCard } from "@/components/mailboxes/ignored-emails-card";
import { MailboxDiagnosticDialog } from "@/components/mailboxes/mailbox-diagnostic-dialog";
import { MailboxFormDialog } from "@/components/mailboxes/mailbox-form-dialog";
import { MailboxListCard } from "@/components/mailboxes/mailbox-list-card";
import {
  buildSchema,
  defaults,
  type CaseType,
  type Diagnostic,
  type FormValues,
  type Mailbox,
  type ProviderPreset,
} from "@/components/mailboxes/mailbox-model";
import { MailboxOauthDialog } from "@/components/mailboxes/mailbox-oauth-dialog";
import { MailboxStats } from "@/components/mailboxes/mailbox-stats";
import { useMailboxMutations } from "@/components/mailboxes/use-mailbox-mutations";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function MailboxesPage() {
  const t = useTranslations();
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
    queryFn: async () => (await api.get("/api/v1/mailboxes")).items,
    refetchInterval: 30_000,
  });
  const caseTypes = useQuery({
    queryKey: ["case-types"],
    // A mailbox is attached to the version in force, which is not always the latest one
    // the list returns (a draft in progress, or an earlier version put back in force).
    queryFn: () =>
      api.get("/api/v1/case-types").then((page) =>
        page.items.map((item) => ({
          ...item,
          id: item.active_version_id ?? item.id,
        })),
      ),
    enabled: can("case_types.view"),
  });
  const providers = useQuery({
    queryKey: ["mail-providers"],
    queryFn: () => api.get("/api/v1/mailboxes/providers"),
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
        const found = await api.get("/api/v1/mailboxes/providers/detect", {
          query: { domain },
        });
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

  const { save, test, sync, oauthStart, oauthDisconnect } = useMailboxMutations(
    {
      t,
      queryClient,
      form,
      editing,
      connectionMethod,
      setDialogOpen,
      setEditing,
      setOauthMailbox,
      setDiagnostic,
    },
  );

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
      additional_case_type_ids: mailbox.additional_case_type_ids ?? [],
      routing_threshold: Math.round((mailbox.routing_threshold ?? 0.7) * 100),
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

      <MailboxStats mailboxes={mailboxes} />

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

      <MailboxListCard
        mailboxes={mailboxes}
        caseTypes={caseTypes}
        test={test}
        sync={sync}
        oauthDisconnect={oauthDisconnect}
        setOauthMailbox={setOauthMailbox}
        openEdit={openEdit}
        openCreate={openCreate}
      />

      <IgnoredEmailsCard />

      <MailboxFormDialog
        dialogOpen={dialogOpen}
        setDialogOpen={setDialogOpen}
        form={form}
        save={save}
        editing={editing}
        recognised={recognised}
        selectedProvider={selectedProvider}
        selectedProviderId={selectedProviderId}
        detectionMessage={detectionMessage}
        emailAddress={emailAddress}
        detecting={detecting}
        chooserOpen={chooserOpen}
        setChooserOpen={setChooserOpen}
        providers={providers}
        applyProvider={applyProvider}
        connectionMethod={connectionMethod}
        setConnectionMethod={setConnectionMethod}
        caseTypes={caseTypes}
        showAdvanced={showAdvanced}
        setShowAdvanced={setShowAdvanced}
      />

      <MailboxOauthDialog
        oauthMailbox={oauthMailbox}
        setOauthMailbox={setOauthMailbox}
        oauthPreset={oauthPreset}
        oauthStart={oauthStart}
        openEdit={openEdit}
      />

      <MailboxDiagnosticDialog
        diagnostic={diagnostic}
        setDiagnostic={setDiagnostic}
        test={test}
        openEdit={openEdit}
      />
    </div>
  );
}
