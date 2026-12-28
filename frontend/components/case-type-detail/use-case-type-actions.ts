"use client";

import type { Dispatch, SetStateAction } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTranslations } from "use-intl";
import { api } from "@/app/api";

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
      api.post("/api/v1/case-types/{case_type_id}/publish", {
        path: { case_type_id: id },
      }),
    onSuccess: async (item) => {
      setMessage(t("caseTypes.detail.published", { version: item.version }));
      await refresh();
    },
  });
  const createVersion = useMutation({
    mutationFn: () =>
      api.post("/api/v1/case-types/{case_type_id}/versions", {
        path: { case_type_id: id },
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  const removeType = useMutation({
    mutationFn: (family: boolean) =>
      api.delete("/api/v1/case-types/{case_type_id}", {
        path: { case_type_id: id },
        query: { family },
      }),
    onSuccess: () => window.location.assign("/case-types"),
  });
  const duplicate = useMutation({
    mutationFn: () =>
      api.post("/api/v1/case-types/{case_type_id}/duplicate", {
        path: { case_type_id: id },
        body: {},
      }),
    onSuccess: (item) => window.location.assign(`/case-types/${item.id}`),
  });
  return { publish, createVersion, removeType, duplicate };
}

export type CaseTypeActions = ReturnType<typeof useCaseTypeActions>;
