"use client";

import type { Dispatch, SetStateAction } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTranslations } from "use-intl";
import { apiJson } from "@/app/api";

import type { CaseType } from "./types";

export function useCaseTypeActions({
  id,
  refresh,
  setMessage,
}: {
  id: string;
  refresh: () => Promise<void>;
  setMessage: Dispatch<SetStateAction<string | undefined>>;
}) {
  const t = useTranslations();
  const publish = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/publish`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(t("caseTypes.detail.published"));
      await refresh();
    },
  });
  const createVersion = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/versions`, {
        method: "POST",
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  const removeType = useMutation({
    mutationFn: (family: boolean) =>
      apiJson(`/api/v1/case-types/${id}?family=${family}`, {
        method: "DELETE",
      }),
    onSuccess: () => window.location.assign("/case-types"),
  });
  const duplicate = useMutation({
    mutationFn: () =>
      apiJson<CaseType>(`/api/v1/case-types/${id}/duplicate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  return { publish, createVersion, removeType, duplicate };
}

export type CaseTypeActions = ReturnType<typeof useCaseTypeActions>;
