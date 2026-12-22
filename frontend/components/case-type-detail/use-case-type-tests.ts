"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTranslations } from "use-intl";
import { apiJson } from "@/app/api";

import type { ConfigurationResult, EmailPreview } from "./types";

export function useCaseTypeTests(id: string) {
  const t = useTranslations();
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [testEmailFile, setTestEmailFile] = useState<File>();
  const testConfiguration = useMutation({
    mutationFn: () =>
      apiJson<ConfigurationResult>(`/api/v1/case-types/${id}/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ values: testValues }),
      }),
  });
  const testEmail = useMutation({
    mutationFn: () => {
      if (!testEmailFile) throw new Error(t("caseTypes.test.emailFileMissing"));
      const form = new FormData();
      form.append("file", testEmailFile);
      return apiJson<EmailPreview>(`/api/v1/case-types/${id}/test-email`, {
        method: "POST",
        body: form,
      });
    },
  });
  return {
    testValues,
    setTestValues,
    testEmailFile,
    setTestEmailFile,
    testConfiguration,
    testEmail,
  };
}

export type CaseTypeTests = ReturnType<typeof useCaseTypeTests>;
