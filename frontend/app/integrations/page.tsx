"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { api, apiJson } from "../api";
import { ConnectorFormDialog } from "@/components/integrations/connector-form-dialog";
import { ConnectorGuideDialog } from "@/components/integrations/connector-guide-dialog";
import { ConnectorHistoryDialog } from "@/components/integrations/connector-history-dialog";
import { ConnectorRemoveDialog } from "@/components/integrations/connector-remove-dialog";
import { ConnectorTable } from "@/components/integrations/connector-table";
import { ConnectorTestDialog } from "@/components/integrations/connector-test-dialog";
import {
  blank,
  json,
  megabytes,
  sameSet,
} from "@/components/integrations/connector-utils";
import type {
  Connector,
  Delivery,
  FormState,
  SendResult,
} from "@/components/integrations/types";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function IntegrationsPage() {
  const t = useTranslations();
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
    // CONTRACT: GET /api/v1/integrations/connectors — payload_kind is a string, the form needs "case" | "document"
    queryFn: () => apiJson<Connector[]>("/api/v1/integrations/connectors"),
  });
  const options = useQuery({
    queryKey: ["connectors", "options"],
    queryFn: () => api.get("/api/v1/integrations/options"),
  });
  const deliveries = useQuery({
    queryKey: ["connectors", history?.id, "deliveries"],
    queryFn: () =>
      api.get("/api/v1/integrations/connectors/{connector_id}/deliveries", {
        path: { connector_id: history?.id ?? "" },
      }),
    enabled: Boolean(history),
  });
  const example = useQuery({
    queryKey: ["connectors", guide?.id, "example"],
    queryFn: () =>
      api.get("/api/v1/integrations/connectors/{connector_id}/example", {
        path: { connector_id: guide?.id ?? "" },
      }),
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
        // CONTRACT: POST /api/v1/integrations/connectors — the body requires connector_type (the server defaults it); the answer's payload_kind is a string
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
      // CONTRACT: PATCH /api/v1/integrations/connectors/{connector_id} — the body requires remove_secret (the server defaults it); the answer's payload_kind is a string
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
      // CONTRACT: PATCH /api/v1/integrations/connectors/{connector_id} — the body requires remove_secret (the server defaults it); the answer's payload_kind is a string
      apiJson<Connector>(
        `/api/v1/integrations/connectors/${item.id}`,
        json("PATCH", { enabled: item.status !== "enabled" }),
      ),
    onSuccess: refresh,
    onError: fail,
  });
  const test = useMutation({
    mutationFn: (item: Connector) =>
      api.post("/api/v1/integrations/connectors/{connector_id}/test", {
        path: { connector_id: item.id },
      }),
    onSuccess: async (result, item) => {
      setNotice(undefined);
      setTested({ name: item.name, result });
      await refresh();
    },
    onError: fail,
  });
  const retry = useMutation({
    mutationFn: (item: Delivery) =>
      api.post("/api/v1/integrations/deliveries/{delivery_id}/retry", {
        path: { delivery_id: item.id },
      }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (item: Connector) =>
      api.delete("/api/v1/integrations/connectors/{connector_id}", {
        path: { connector_id: item.id },
      }),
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
      <ConnectorTable
        connectors={connectors}
        options={options}
        toggle={toggle}
        test={test}
        retry={retry}
        openForm={openForm}
        setHistory={setHistory}
        setGuide={setGuide}
        setRemoving={setRemoving}
      />

      <ConnectorFormDialog
        editing={editing}
        setEditing={setEditing}
        current={current}
        form={form}
        setForm={setForm}
        initial={initial}
        options={options}
        limit={limit}
        save={save}
      />

      <ConnectorTestDialog tested={tested} setTested={setTested} />

      <ConnectorGuideDialog
        guide={guide}
        setGuide={setGuide}
        example={example}
      />

      <ConnectorRemoveDialog
        removing={removing}
        setRemoving={setRemoving}
        remove={remove}
      />

      <ConnectorHistoryDialog
        history={history}
        setHistory={setHistory}
        deliveries={deliveries}
        retry={retry}
      />
    </>
  );
}
