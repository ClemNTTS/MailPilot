"use client";

import type { Dispatch, SetStateAction } from "react";
import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { apiJson, apiList } from "@/app/api";
import type { CaseValue, Detail, PortalLink } from "@/components/case/types";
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
    queryFn: () =>
      apiList<{ id: string; case_id?: string; cause: string }>(
        `/api/v1/exceptions?${new URLSearchParams({
          status: "todo",
          case_id: id,
          page_size: "100",
        })}`,
      ),
    enabled: staff,
    retry: false,
  });
  const portalLinks = useQuery({
    queryKey: ["portal-links", id],
    queryFn: () => apiJson<PortalLink[]>(`/api/v1/cases/${id}/portal-links`),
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
      return apiJson(`/api/v1/cases/${id}/values/${editing.field_id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          display_value: draft,
          source_type: "human",
          comment,
        }),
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
      apiJson<{ fields: string[] }>(`/api/v1/cases/${id}/request-information`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields }),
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
      apiJson(
        `/api/v1/cases/${id}/pipeline${selected ? `?step=${encodeURIComponent(selected)}` : ""}`,
        { method: "POST" },
      ),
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
      apiJson(`/api/v1/cases/${id}/generate/${templateId}`, { method: "POST" }),
    onSuccess: async () => {
      toast.success(t("cases.detail.toast.generationQueued"));
      await refresh();
    },
  });
  const createPortal = useMutation({
    mutationFn: () =>
      apiJson<PortalLink>(`/api/v1/cases/${id}/portal-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipient_email: portalRecipient,
          allowed_field_keys: portalFields,
          requested_documents: portalDocuments
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
          expires_in_hours: 72,
          max_uses: 1,
        }),
      }),
    onSuccess: async (link) => {
      setCreatedPortalUrl(link.public_url || "");
      await queryClient.invalidateQueries({ queryKey: ["portal-links", id] });
    },
  });
  const revokePortal = useMutation({
    mutationFn: (linkId: string) =>
      apiJson<void>(`/api/v1/portal-links/${linkId}`, { method: "DELETE" }),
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
