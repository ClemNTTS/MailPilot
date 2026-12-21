"use client";

import Link from "next/link";
import { use } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Beaker, Check, Copy, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { apiJson } from "../../api";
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

type Template = {
  id: string;
  name: string;
  file_type: string;
  original_filename: string;
  detected_variables: string[];
  variable_mapping: Record<string, string>;
  version: number;
  status: "draft" | "published" | "superseded";
};
type AvailableField = { key: string; label: string; case_type: string };
type Detail = {
  template: Template;
  versions: Template[];
  available_fields: AvailableField[];
};
type CasePage = {
  items: Array<{ id: string; external_reference: string; title: string }>;
};

export default function TemplateDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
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
    queryFn: () => apiJson<Detail>(`/api/v1/templates/${id}`),
  });
  const cases = useQuery({
    queryKey: ["template-test-cases"],
    queryFn: () =>
      apiJson<CasePage>(
        "/api/v1/cases?page_size=100&sort_by=updated_at&sort_direction=desc",
      ),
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
      apiJson(`/api/v1/templates/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ variable_mapping: mapping }),
      }),
    onSuccess: async () => {
      setMessage("Mapping enregistré et ajouté à l’audit.");
      await refresh();
    },
  });
  const publish = useMutation({
    mutationFn: () =>
      apiJson(`/api/v1/templates/${id}/publish`, { method: "POST" }),
    onSuccess: async () => {
      setMessage("Template publié. Il peut être utilisé dans les dossiers.");
      await refresh();
    },
  });
  const createVersion = useMutation({
    mutationFn: () =>
      apiJson<Template>(`/api/v1/templates/${id}/versions`, { method: "POST" }),
    onSuccess: (item) => window.location.assign(`/templates/${item.id}`),
  });
  const test = useMutation({
    mutationFn: () =>
      apiJson<{ filename: string }>(`/api/v1/templates/${id}/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ case_id: testCaseId }),
      }),
    onSuccess: (result) =>
      setMessage(
        `Test « ${result.filename} » mis en file. Le résultat apparaîtra dans le dossier.`,
      ),
  });
  const item = detail.data?.template;
  const unmapped = useMemo(
    () =>
      item?.detected_variables.filter((variable) => !mapping[variable]) || [],
    [item, mapping],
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
          {detail.error?.message || "Template introuvable."}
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
          Retour aux templates
        </Link>
      </Button>
      <PageHeader
        eyebrow={`Template Office · version ${item.version}`}
        title={item.name}
        description={`${item.original_filename} · ${item.file_type.toUpperCase()}`}
        actions={
          <>
            <Badge variant={draftVersion ? "secondary" : "success"}>
              {draftVersion ? "Brouillon" : "Publié"}
            </Badge>
            {!manage ? null : editable ? (
              <Button
                disabled={busy || unmapped.length > 0}
                onClick={() => publish.mutate()}
              >
                <Check />
                Publier
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => createVersion.mutate()}>
                <Copy />
                Nouvelle version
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
          <CardTitle>Historique des versions</CardTitle>
          <CardDescription>
            Les documents générés conservent la version exacte du modèle.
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
            <CardTitle>Mapping des variables</CardTitle>
            <CardDescription>
              Chaque variable doit pointer vers une donnée connue avant
              publication.
            </CardDescription>
          </div>
          {editable && (
            <Button
              disabled={busy || unmapped.length > 0}
              onClick={() => save.mutate()}
            >
              <Save />
              Enregistrer
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {editable && unmapped.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                Variables à mapper : {unmapped.join(", ")}
              </AlertDescription>
            </Alert>
          )}
          {item.detected_variables.map((variable) => (
            <div
              key={variable}
              className="grid items-center gap-3 rounded-xl border p-4 sm:grid-cols-[minmax(10rem,auto)_1fr]"
            >
              <code className="rounded bg-muted px-2 py-1 text-sm">{`{{${variable}}}`}</code>
              <NativeSelect
                aria-label={`Champ pour ${variable}`}
                disabled={!editable}
                value={mapping[variable] || ""}
                onChange={(event) =>
                  setMapping({ ...mapping, [variable]: event.target.value })
                }
              >
                <option value="">Sélectionner un champ…</option>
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
          {!item.detected_variables.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Aucune variable détectée : le template peut être publié tel quel.
            </p>
          )}
        </CardContent>
      </Card>
      {mayTest && (
        <Card>
          <CardHeader>
            <CardTitle>Tester avec un dossier</CardTitle>
            <CardDescription>
              Le rendu est produit en arrière-plan sans publier le brouillon.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-2">
              <Label>Dossier de test</Label>
              <NativeSelect
                value={testCaseId}
                onChange={(event) => setTestCaseId(event.target.value)}
              >
                <option value="">Choisir un dossier…</option>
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
              Tester la génération
            </Button>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Syntaxe prise en charge</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          <p>
            Variables simples : <code>{"{{company_name}}"}</code> et{" "}
            <code>{"{{case.reference}}"}</code>.
          </p>
          <p className="mt-2 text-muted-foreground">
            Les blocs conditionnels et les boucles sont détectés puis refusés
            explicitement.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
