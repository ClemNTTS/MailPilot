"use client";

import { useMutation, type QueryClient } from "@tanstack/react-query";
import { type UseFormReturn } from "react-hook-form";

import { apiJson } from "@/app/api";
import { type T } from "@/lib/i18n";
import {
  defaults,
  type Diagnostic,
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
  return { save, test, sync, oauthStart, oauthDisconnect };
}

export type MailboxMutations = ReturnType<typeof useMailboxMutations>;
