"use client";

import Link from "next/link";
import { use } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Beaker, Check, Copy, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "../../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";

export default function TemplateDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations();
  const queryClient = useQueryClient();
  const can = useCan();
  const manage = can("templates.manage");
  // The test renders a document from a case: both rights are needed.
  const mayTest = can("documents.generate") && can("cases.view");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [testCaseId, setTestCaseId] = useState("");
  const [message, setMessage] = useState<string>();
  const detail = useQuery({
    queryKey: ["template", id],
    queryFn: () =>
      api.get("/api/v1/templates/{template_id}", {
        path: { template_id: id },
      }),
  });
  const cases = useQuery({
    queryKey: ["template-test-cases"],
    queryFn: () =>
      api.get("/api/v1/cases", {
        query: {
          page_size: 100,
          sort_by: "updated_at",
          sort_direction: "desc",
        },
      }),
    enabled: mayTest,
  });
  useEffect(() => {
    if (detail.data) setMapping(detail.data.template.variable_mapping || {});
  }, [detail.data]);
  useEffect(() => {
    if (!testCaseId && cases.data?.items[0])
      setTestCaseId(cases.data.items[0].id);
  }, [cases.data, testCaseId]);
  const refresh = async () =>
    queryClient.invalidateQueries({ queryKey: ["template", id] });
  const save = useMutation({
    mutationFn: () =>
      api.patch("/api/v1/templates/{template_id}", {
        path: { template_id: id },
        body: { variable_mapping: mapping },
      }),
    onSuccess: async () => {
      setMessage(t("templates.detail.mappingSaved"));
      await refresh();
    },
  });
  const publish = useMutation({
    mutationFn: () =>
      api.post("/api/v1/templates/{template_id}/publish", {
        path: { template_id: id },
      }),
    onSuccess: async () => {
      setMessage(t("templates.detail.published"));
      await refresh();
    },
  });
  const createVersion = useMutation({
    mutationFn: () =>
      api.post("/api/v1/templates/{template_id}/versions", {
        path: { template_id: id },
      }),
    onSuccess: (item) => window.location.assign(`/templates/${item.id}`),
  });
  const test = useMutation({
    mutationFn: () =>
      api.post("/api/v1/templates/{template_id}/test", {
        path: { template_id: id },
        body: { case_id: testCaseId },
      }),
    onSuccess: (result) =>
      setMessage(
        t("templates.detail.testQueued", { filename: result.filename }),
      ),
  });
  const item = detail.data?.template;
  const variables = useMemo(() => item?.detected_variables ?? [], [item]);
  const unmapped = useMemo(
    () => variables.filter((variable) => !mapping[variable]),
    [variables, mapping],
  );
  const error =
    detail.error ||
    save.error ||
    publish.error ||
    createVersion.error ||
    test.error;
  if (detail.isPending) return <Skeleton className="h-[35rem] rounded-2xl" />;
  if (!item || !detail.data)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {detail.error?.message || t("templates.detail.notFound")}
        </AlertDescription>
      </Alert>
    );
  const draftVersion = item.status === "draft";
  const editable = manage && draftVersion;
  const busy =
    save.isPending ||
    publish.isPending ||
    createVersion.isPending ||
    test.isPending;
  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/templates">
          <ArrowLeft />
          {t("templates.detail.back")}
        </Link>
      </Button>
      <PageHeader
        eyebrow={t("templates.detail.eyebrow", { version: item.version })}
        title={item.name}
        description={`${item.original_filename} · ${item.file_type.toUpperCase()}`}
        actions={
          <>
            <Badge variant={draftVersion ? "secondary" : "success"}>
              {draftVersion
                ? t("templates.status.draft")
                : t("templates.status.published")}
            </Badge>
            {!manage ? null : editable ? (
              <Button
                disabled={busy || unmapped.length > 0}
                onClick={() => publish.mutate()}
              >
                <Check />
                {t("common.publish")}
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => createVersion.mutate()}>
                <Copy />
                {t("templates.detail.newVersion")}
              </Button>
            )}
          </>
        }
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("templates.detail.history.title")}</CardTitle>
          <CardDescription>
            {t("templates.detail.history.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {detail.data.versions.map((version) => (
            <Button
              key={version.id}
              asChild
              size="sm"
              variant={version.id === id ? "default" : "outline"}
            >
              <Link href={`/templates/${version.id}`}>
                v{version.version} · {version.status}
              </Link>
            </Button>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>{t("templates.detail.mapping.title")}</CardTitle>
            <CardDescription>
              {t("templates.detail.mapping.description")}
            </CardDescription>
          </div>
          {editable && (
            <Button
              disabled={busy || unmapped.length > 0}
              onClick={() => save.mutate()}
            >
              <Save />
              {t("common.save")}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {editable && unmapped.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                {t("templates.detail.mapping.unmapped", {
                  variables: unmapped.join(", "),
                })}
              </AlertDescription>
            </Alert>
          )}
          {variables.map((variable) => (
            <div
              key={variable}
              className="grid items-center gap-3 rounded-xl border p-4 sm:grid-cols-[minmax(10rem,auto)_1fr]"
            >
              <code className="rounded bg-muted px-2 py-1 text-sm">{`{{${variable}}}`}</code>
              <NativeSelect
                aria-label={t("templates.detail.mapping.fieldFor", {
                  variable,
                })}
                disabled={!editable}
                value={mapping[variable] || ""}
                onChange={(event) =>
                  setMapping({ ...mapping, [variable]: event.target.value })
                }
              >
                <option value="">{t("templates.detail.mapping.choose")}</option>
                {detail.data.available_fields.map((field) => (
                  <option
                    key={`${field.case_type}:${field.key}`}
                    value={field.key}
                  >
                    {field.case_type} · {field.label} ({field.key})
                  </option>
                ))}
              </NativeSelect>
            </div>
          ))}
          {!variables.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("templates.detail.mapping.none")}
            </p>
          )}
        </CardContent>
      </Card>
      {mayTest && (
        <Card>
          <CardHeader>
            <CardTitle>{t("templates.detail.test.title")}</CardTitle>
            <CardDescription>
              {t("templates.detail.test.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-2">
              <Label>{t("templates.detail.test.label")}</Label>
              <NativeSelect
                value={testCaseId}
                onChange={(event) => setTestCaseId(event.target.value)}
              >
                <option value="">{t("templates.detail.test.choose")}</option>
                {cases.data?.items.map((caseItem) => (
                  <option key={caseItem.id} value={caseItem.id}>
                    {caseItem.external_reference} · {caseItem.title}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button
              disabled={busy || !testCaseId || unmapped.length > 0}
              onClick={() => test.mutate()}
            >
              <Beaker />
              {t("templates.detail.test.submit")}
            </Button>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("templates.detail.syntax.title")}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          <p>
            {t.rich("templates.detail.syntax.simple", {
              // The message names the variable; the braces are the template's syntax.
              code: (chunks) => (
                <code>
                  {"{{"}
                  {chunks}
                  {"}}"}
                </code>
              ),
            })}
          </p>
          <p className="mt-2 text-muted-foreground">
            {t("templates.detail.syntax.blocks")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
