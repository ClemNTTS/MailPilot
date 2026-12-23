"use client";

import type { Dispatch, SetStateAction } from "react";
import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api, apiJson } from "@/app/api";
import type { CaseValue, Detail } from "@/components/case/types";
import { stepLabel } from "@/lib/case-labels";
import type { T } from "@/lib/i18n";

export function useCaseQueries({
  id,
  staff,
  mayContact,
}: {
  id: string;
  staff: boolean;
  mayContact: boolean;
}) {
  const detail = useQuery({
    queryKey: ["case-detail", id],
    // CONTRACT: GET /api/v1/cases/{case_id} — attachments[] are free dicts (the screen reads id, filename, mime_type, size, status, page_count, security_reason, antivirus_status, download_url) and documents[].input_snapshot too (template_version, values)
    queryFn: () => apiJson<Detail>(`/api/v1/cases/${id}`),
    refetchInterval: (query) =>
      query.state.data?.pipeline.some((run) =>
        ["queued", "running"].includes(run.status),
      )
        ? 3000
        : // Put off because the AI engine is busy: it resumes by itself in minutes.
          query.state.data?.pipeline.some((run) => run.status === "waiting")
          ? 15000
          : false,
  });
  // Problems of this case still to settle, for the banner.
  const problems = useQuery({
    queryKey: ["exceptions", "case", id],
    queryFn: async () =>
      (
        await api.get("/api/v1/exceptions", {
          query: { status: "todo", case_id: id, page_size: 100 },
        })
      ).items,
    enabled: staff,
    retry: false,
  });
  const portalLinks = useQuery({
    queryKey: ["portal-links", id],
    queryFn: () =>
      api.get("/api/v1/cases/{case_id}/portal-links", {
        path: { case_id: id },
      }),
    enabled: mayContact,
  });
  return { detail, problems, portalLinks };
}
export type CaseQueries = ReturnType<typeof useCaseQueries>;

export function useCaseMutations({
  id,
  t,
  queryClient,
  editing,
  setEditing,
  draft,
  comment,
  portalRecipient,
  portalFields,
  portalDocuments,
  setCreatedPortalUrl,
}: {
  id: string;
  t: T;
  queryClient: QueryClient;
  editing: CaseValue | undefined;
  setEditing: Dispatch<SetStateAction<CaseValue | undefined>>;
  draft: string;
  comment: string;
  portalRecipient: string;
  portalFields: string[];
  portalDocuments: string;
  setCreatedPortalUrl: Dispatch<SetStateAction<string>>;
}) {
  const refresh = async () =>
    queryClient.invalidateQueries({ queryKey: ["case-detail", id] });
  const correct = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error(t("cases.detail.correction.noField"));
      return api.put("/api/v1/cases/{case_id}/values/{field_id}", {
        path: { case_id: id, field_id: editing.field_id },
        body: {
          display_value: draft,
          source_type: "human",
          comment,
        },
      });
    },
    onSuccess: async () => {
      setEditing(undefined);
      toast.success(t("cases.detail.toast.valueSaved"));
      await refresh();
    },
  });
  const requestInfo = useMutation({
    mutationFn: (fields: string[]) =>
      api.post("/api/v1/cases/{case_id}/request-information", {
        path: { case_id: id },
        body: { fields },
      }),
    onSuccess: (result) =>
      toast.success(
        t("cases.detail.toast.requestQueued", {
          fields: result.fields.join(", "),
        }),
      ),
  });
  const retry = useMutation({
    mutationFn: (selected?: string) =>
      api.post("/api/v1/cases/{case_id}/pipeline", {
        path: { case_id: id },
        query: { step: selected || undefined },
      }),
    onSuccess: async (_, selected) => {
      toast.success(
        selected
          ? t("cases.detail.toast.stepRestarted", {
              step: stepLabel(t, selected),
            })
          : t("cases.detail.toast.analysisRestarted"),
      );
      await refresh();
    },
  });
  const generate = useMutation({
    mutationFn: (templateId: string) =>
      api.post("/api/v1/cases/{case_id}/generate/{template_id}", {
        path: { case_id: id, template_id: templateId },
      }),
    onSuccess: async () => {
      toast.success(t("cases.detail.toast.generationQueued"));
      await refresh();
    },
  });
  const createPortal = useMutation({
    mutationFn: () =>
      api.post("/api/v1/cases/{case_id}/portal-links", {
        path: { case_id: id },
        body: {
          recipient_email: portalRecipient,
          allowed_field_keys: portalFields,
          requested_documents: portalDocuments
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
          expires_in_hours: 72,
          max_uses: 1,
        },
      }),
    onSuccess: async (link) => {
      setCreatedPortalUrl(link.public_url || "");
      await queryClient.invalidateQueries({ queryKey: ["portal-links", id] });
    },
  });
  const revokePortal = useMutation({
    mutationFn: (linkId: string) =>
      api.delete("/api/v1/portal-links/{link_id}", {
        path: { link_id: linkId },
      }),
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: ["portal-links", id] }),
  });
  return {
    refresh,
    correct,
    requestInfo,
    retry,
    generate,
    createPortal,
    revokePortal,
  };
}
export type CaseMutations = ReturnType<typeof useCaseMutations>;
