"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";

import { useTranslations } from "use-intl";
import { api, apiJson } from "../../api";
import { CaseTypeHeader } from "@/components/case-type-detail/case-type-header";
import { DeleteDialog } from "@/components/case-type-detail/delete-dialog";
import { FieldDialog } from "@/components/case-type-detail/field-dialog";
import { FieldsCard } from "@/components/case-type-detail/fields-card";
import { GeneralInformation } from "@/components/case-type-detail/general-information";
import { TestDialog } from "@/components/case-type-detail/test-dialog";
import type { CaseTypeDetail } from "@/components/case-type-detail/types";
import { useCaseTypeActions } from "@/components/case-type-detail/use-case-type-actions";
import { useCaseTypeTests } from "@/components/case-type-detail/use-case-type-tests";
import { useFieldEditor } from "@/components/case-type-detail/use-field-editor";
import { VersionsCard } from "@/components/case-type-detail/versions-card";
import { fieldSuggestionsKey } from "@/components/case-types/field-picker";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function CaseTypeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations();
  const queryClient = useQueryClient();
  // Without this right the page only shows the configuration: nothing can be changed.
  const manage = useCan()("case_types.manage");
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [testDialog, setTestDialog] = useState(false);
  const [message, setMessage] = useState<string>();

  const caseType = useQuery({
    queryKey: ["case-type", id],
    queryFn: () =>
      // CONTRACT: GET /api/v1/case-types/{case_type_id} — response_templates is a free dict; the screen edits {subject, body} per kind of reply
      apiJson<CaseTypeDetail>(`/api/v1/case-types/${id}`),
  });
  const fields = useQuery({
    queryKey: ["case-type-fields", id],
    queryFn: async () =>
      (
        await api.get("/api/v1/case-types/{case_type_id}/fields", {
          path: { case_type_id: id },
        })
      ).items,
  });
  const versions = useQuery({
    queryKey: ["case-type-versions", id],
    queryFn: async () =>
      (
        await api.get("/api/v1/case-types/{case_type_id}/versions", {
          path: { case_type_id: id },
        })
      ).items,
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["case-type", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-type-fields", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-type-versions", id] }),
      queryClient.invalidateQueries({ queryKey: ["case-types"] }),
      queryClient.invalidateQueries({ queryKey: fieldSuggestionsKey(id) }),
    ]);
  };

  const actions = useCaseTypeActions({ id, refresh, setMessage });
  const { publish, createVersion, duplicate, removeType } = actions;
  const editor = useFieldEditor({ id, fields, refresh, setMessage });
  const { addSuggestion } = editor;
  const tests = useCaseTypeTests(id);

  const current = caseType.data;
  const draftVersion = current?.status === "draft";
  const editable = manage && draftVersion;

  if (caseType.isPending) return <Skeleton className="h-[32rem] rounded-2xl" />;
  if (!current || caseType.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {caseType.error?.message || t("caseTypes.detail.notFound")}
        </AlertDescription>
      </Alert>
    );
  }

  const mutationError =
    publish.error ||
    createVersion.error ||
    duplicate.error ||
    addSuggestion.error;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/case-types">
          <ArrowLeft className="size-4" />
          {t("caseTypes.detail.back")}
        </Link>
      </Button>
      <CaseTypeHeader
        current={current}
        editable={editable}
        manage={manage}
        draftVersion={draftVersion}
        actions={actions}
        setDeleteDialog={setDeleteDialog}
        setTestDialog={setTestDialog}
      />

      {(message || mutationError) && (
        <Alert variant={mutationError ? "destructive" : "default"}>
          <AlertDescription>
            {mutationError?.message || message}
          </AlertDescription>
        </Alert>
      )}

      <VersionsCard id={id} versions={versions} />

      <GeneralInformation
        current={current}
        editable={editable}
        fields={(fields.data ?? []).map((item) => ({
          key: item.key,
          label: item.label,
        }))}
        onSaved={refresh}
      />

      <FieldsCard
        id={id}
        editable={editable}
        manage={manage}
        fields={fields}
        editor={editor}
      />

      <DeleteDialog
        deleteDialog={deleteDialog}
        setDeleteDialog={setDeleteDialog}
        current={current}
        editable={editable}
        versions={versions}
        removeType={removeType}
      />

      <FieldDialog fields={fields} editor={editor} />

      <TestDialog
        testDialog={testDialog}
        setTestDialog={setTestDialog}
        fields={fields}
        tests={tests}
      />
    </div>
  );
}
