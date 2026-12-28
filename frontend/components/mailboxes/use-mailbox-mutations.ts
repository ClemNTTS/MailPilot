"use client";

import { useMutation, type QueryClient } from "@tanstack/react-query";
import { type UseFormReturn } from "react-hook-form";

import { api } from "@/app/api";
import { type T } from "@/lib/i18n";
import {
  defaults,
  type DiagnosticState,
  type FormValues,
  type Mailbox,
} from "./mailbox-model";

export function useMailboxMutations({
  t,
  queryClient,
  form,
  editing,
  connectionMethod,
  setDialogOpen,
  setEditing,
  setOauthMailbox,
  setDiagnostic,
}: {
  t: T;
  queryClient: QueryClient;
  form: UseFormReturn<FormValues>;
  editing: Mailbox | undefined;
  connectionMethod: "password" | "oauth";
  setDialogOpen: (value: boolean) => void;
  setEditing: (value: Mailbox | undefined) => void;
  setOauthMailbox: (value: Mailbox | undefined) => void;
  setDiagnostic: (value: DiagnosticState | undefined) => void;
}) {
  const save = useMutation({
    mutationFn: async (values: FormValues) => {
      if (
        !editing &&
        values.provider !== "mailpit" &&
        connectionMethod === "password" &&
        !values.password
      )
        throw new Error(t("mailboxes.validation.passwordRequired"));
      const { password, ...rest } = values;
      const payload = {
        ...rest,
        name: values.name || values.email_address,
        username: values.username || values.email_address,
        case_type_id: values.case_type_id || null,
        // The first type is never also an additional one.
        additional_case_type_ids: values.case_type_id
          ? values.additional_case_type_ids.filter(
              (id) => id !== values.case_type_id,
            )
          : [],
        routing_threshold: values.routing_threshold / 100,
        auth_mode: connectionMethod,
      };
      // An empty password leaves the stored one as it is.
      return editing
        ? api.patch("/api/v1/mailboxes/{mailbox_id}", {
            path: { mailbox_id: editing.id },
            body: password ? { ...payload, password } : payload,
          })
        : api.post("/api/v1/mailboxes", { body: { ...payload, password } });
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
      const result = await api.post("/api/v1/mailboxes/{mailbox_id}/test", {
        path: { mailbox_id: mailbox.id },
      });
      return { mailbox, message: result.message, checks: result.checks ?? [] };
    },
    onSuccess: async (result) => {
      setDiagnostic(result);
      await queryClient.invalidateQueries({ queryKey: ["mailboxes"] });
    },
  });
  const sync = useMutation({
    mutationFn: (id: string) =>
      api.post("/api/v1/mailboxes/{mailbox_id}/sync", {
        path: { mailbox_id: id },
      }),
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
        return api.post("/api/v1/oauth/{provider_id}/simulate/{mailbox_id}", {
          path: { provider_id: provider, mailbox_id: mailbox.id },
        });
      }
      const result = await api.post(
        "/api/v1/oauth/{provider_id}/authorize/{mailbox_id}",
        { path: { provider_id: provider, mailbox_id: mailbox.id } },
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
      api.delete("/api/v1/oauth/{mailbox_id}", {
        path: { mailbox_id: mailbox.id },
      }),
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
  });
  return { save, test, sync, oauthStart, oauthDisconnect };
}

export type MailboxMutations = ReturnType<typeof useMailboxMutations>;
