"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Save } from "lucide-react";

import { useTranslations } from "use-intl";
import { apiJson } from "@/app/api";
import { TemplateEditor } from "@/components/template-editor";
import {
  DecisionRules,
  type DecisionRulesValue,
} from "@/components/case-type/decision-rules";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { defaultResponseTemplates, replyLabel } from "./labels";
import type { CaseType, ResponseTemplate } from "./types";

export function GeneralInformation({
  current,
  editable,
  fields,
  onSaved,
}: {
  current: CaseType;
  editable: boolean;
  fields: Array<{ key: string; label: string }>;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations();
  const [name, setName] = useState(current.name);
  const [description, setDescription] = useState(current.description);
  const [responseTemplates, setResponseTemplates] = useState<
    Record<string, ResponseTemplate>
  >(() => ({
    ...defaultResponseTemplates(t),
    ...(current.response_templates || {}),
  }));
  const [decisionRules, setDecisionRules] = useState<DecisionRulesValue>(
    current.decision_rules || {},
  );
  const save = useMutation({
    mutationFn: () =>
      apiJson(`/api/v1/case-types/${current.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          description,
          response_templates: responseTemplates,
          decision_rules: decisionRules,
        }),
      }),
    onSuccess: onSaved,
  });
  const updateTemplate = (
    kind: string,
    key: keyof ResponseTemplate,
    value: string,
  ) => {
    setResponseTemplates((templates) => ({
      ...templates,
      [kind]: { ...templates[kind], [key]: value },
    }));
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("caseTypes.general.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.general.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormField label={t("common.name")}>
            <Input
              aria-label={t("caseTypes.general.nameLabel")}
              disabled={!editable}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>
          <FormField label={t("common.description")}>
            <Textarea
              aria-label={t("caseTypes.general.descriptionLabel")}
              disabled={!editable}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("caseTypes.replies.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.replies.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          {Object.entries(responseTemplates).map(([kind, template]) => (
            <div
              key={kind}
              className="space-y-3 rounded-xl border bg-muted/20 p-4"
            >
              <h3 className="font-medium">{replyLabel(t, kind)}</h3>
              <TemplateEditor
                id={`reply-${kind}`}
                name={replyLabel(t, kind)}
                subject={template.subject}
                body={template.body}
                disabled={!editable}
                onChange={(key, value) => updateTemplate(kind, key, value)}
              />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("caseTypes.decision.title")}</CardTitle>
          <CardDescription>
            {t("caseTypes.decision.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DecisionRules
            value={decisionRules}
            onChange={setDecisionRules}
            disabled={!editable}
            fields={fields}
          />
        </CardContent>
      </Card>
      {save.error && (
        <Alert variant="destructive">
          <AlertDescription>{save.error.message}</AlertDescription>
        </Alert>
      )}
      {editable && (
        <Button
          disabled={
            save.isPending ||
            name.trim().length < 3 ||
            description.trim().length < 10
          }
          onClick={() => save.mutate()}
        >
          <Save className="size-4" />
          {t("caseTypes.general.saveAll")}
        </Button>
      )}
    </div>
  );
}

function FormField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
