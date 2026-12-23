"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useTranslations } from "use-intl";
import { api, apiJson } from "@/app/api";

import type { EmailPreview } from "./types";

export function useCaseTypeTests(id: string) {
  const t = useTranslations();
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [testEmailFile, setTestEmailFile] = useState<File>();
  const testConfiguration = useMutation({
    mutationFn: () =>
      api.post("/api/v1/case-types/{case_type_id}/test", {
        path: { case_type_id: id },
        body: { values: testValues },
      }),
  });
  const testEmail = useMutation({
    mutationFn: () => {
      if (!testEmailFile) throw new Error(t("caseTypes.test.emailFileMissing"));
      const form = new FormData();
      form.append("file", testEmailFile);
      // CONTRACT: POST /api/v1/case-types/{case_type_id}/test-email — metrics and values[].source are free dicts; the screen reads metrics.provider/tokens and source.type/filename/excerpt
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
