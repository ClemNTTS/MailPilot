"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, KeyRound, Save } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { api, apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { AIEngineCard } from "@/components/settings/ai-engine-card";
import { ApiKeysCard } from "@/components/settings/api-keys-card";
import { OAuthAppsCard } from "@/components/settings/oauth-apps-card";
import { VersionCard } from "@/components/settings/version-card";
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
import { Skeleton } from "@/components/ui/skeleton";

type OperationalSettings = {
  high_confidence_threshold: number;
  human_review_threshold: number;
  max_auto_replies_per_case: number;
  ai_max_cases_per_minute: number;
  attachment_max_size_mb: number;
  automatic_responses_enabled: boolean;
  ocr_enabled: boolean;
  ocr_languages: string;
  retention_days: number;
  rag_min_score: number;
};
type SettingsResponse = { settings: OperationalSettings };
const defaults: OperationalSettings = {
  high_confidence_threshold: 0.9,
  human_review_threshold: 0.7,
  max_auto_replies_per_case: 1,
  ai_max_cases_per_minute: 5,
  attachment_max_size_mb: 15,
  automatic_responses_enabled: true,
  ocr_enabled: true,
  ocr_languages: "fra+eng",
  retention_days: 365,
  rag_min_score: 0.05,
};

export default function SettingsPage() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const can = useCan();
  const [settings, setSettings] = useState(defaults);
  const [organizationName, setOrganizationName] = useState("");
  const [message, setMessage] = useState<string>();
  const manages = can("settings.manage");
  const remote = useQuery({
    queryKey: ["settings"],
    enabled: manages,
    queryFn: async () => {
      const [body, organization] = await Promise.all([
        // CONTRACT: GET /api/v1/settings — every key of `settings` is optional
        // (OrganizationSettingsIn, the request model, is reused for the answer); the
        // form needs them all present.
        apiJson<SettingsResponse>("/api/v1/settings"),
        api.get("/api/v1/organization"),
      ]);
      return { ...body, organization };
    },
  });
  useEffect(() => {
    if (remote.data) {
      setSettings(remote.data.settings);
      setOrganizationName(remote.data.organization.name);
    }
  }, [remote.data]);
  const saveSettings = useMutation({
    mutationFn: () =>
      // CONTRACT: PATCH /api/v1/settings — answers OrganizationSettingsIn, whose keys
      // are all optional; the form needs them all present.
      apiJson<OperationalSettings>("/api/v1/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      }),
    onSuccess: async (body) => {
      setSettings(body);
      setMessage(t("settings.saved"));
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const saveOrganization = useMutation({
    mutationFn: () =>
      api.patch("/api/v1/organization", { body: { name: organizationName } }),
    onSuccess: async () => {
      setMessage(t("settings.organization.updated"));
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const password = useMutation({
    mutationFn: (data: FormData) =>
      api.post("/api/v1/auth/password", {
        body: {
          current_password: String(data.get("current_password") ?? ""),
          new_password: String(data.get("new_password") ?? ""),
        },
      }),
    onSuccess: async () => {
      await api.post("/api/v1/auth/logout");
      window.location.assign("/login");
    },
  });
  const error =
    remote.error ||
    saveSettings.error ||
    saveOrganization.error ||
    password.error;
  const number = (key: keyof OperationalSettings, value: string) =>
    setSettings((current) => ({ ...current, [key]: Number(value) }));
  if (manages && remote.isPending)
    return <Skeleton className="h-[38rem] rounded-2xl" />;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("settings.eyebrow")}
        title={t("settings.title")}
        description={
          manages
            ? t("settings.description")
            : t("settings.descriptionPasswordOnly")
        }
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      {can("system.update") && <VersionCard />}
      <div className="grid gap-4 lg:grid-cols-2">
        {manages && (
          <Card>
            <CardHeader>
              <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Building2 />
              </div>
              <CardTitle>{t("settings.organization.title")}</CardTitle>
              <CardDescription>
                {t("settings.organization.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>{t("common.name")}</Label>
                <Input
                  value={organizationName}
                  onChange={(event) => setOrganizationName(event.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t("settings.organization.slug", {
                  slug: remote.data?.organization.slug ?? "",
                })}
              </p>
              <Button
                disabled={
                  organizationName.trim().length < 2 ||
                  saveOrganization.isPending
                }
                onClick={() => saveOrganization.mutate()}
              >
                <Save />
                {t("common.save")}
              </Button>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <KeyRound />
            </div>
            <CardTitle>{t("settings.password.title")}</CardTitle>
            <CardDescription>
              {t("settings.password.description")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                password.mutate(new FormData(event.currentTarget));
              }}
            >
              <div className="space-y-2">
                <Label>{t("settings.password.current")}</Label>
                <Input
                  name="current_password"
                  type="password"
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-2">
                <Label>{t("settings.password.new")}</Label>
                <Input
                  name="new_password"
                  type="password"
                  required
                  minLength={12}
                />
              </div>
              <Button disabled={password.isPending}>
                {t("settings.password.submit")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
      {manages && <AIEngineCard />}
      {manages && <OAuthAppsCard />}
      {can("api_keys.manage") && <ApiKeysCard />}
      {manages && (
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.rules.title")}</CardTitle>
            <CardDescription>{t("settings.rules.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <NumberField
                label={t("settings.rules.highConfidence")}
                value={settings.high_confidence_threshold}
                min={0}
                max={1}
                step={0.05}
                onChange={(value) => number("high_confidence_threshold", value)}
              />
              <NumberField
                label={t("settings.rules.humanReview")}
                value={settings.human_review_threshold}
                min={0}
                max={1}
                step={0.05}
                onChange={(value) => number("human_review_threshold", value)}
              />
              <NumberField
                label={t("settings.rules.maxReplies")}
                value={settings.max_auto_replies_per_case}
                min={0}
                max={10}
                onChange={(value) => number("max_auto_replies_per_case", value)}
              />
              <NumberField
                label={t("settings.rules.casesPerMinute")}
                value={settings.ai_max_cases_per_minute}
                min={0}
                max={600}
                onChange={(value) => number("ai_max_cases_per_minute", value)}
              />
              <NumberField
                label={t("settings.rules.attachmentSize")}
                value={settings.attachment_max_size_mb}
                min={1}
                max={100}
                onChange={(value) => number("attachment_max_size_mb", value)}
              />
              <div className="space-y-2">
                <Label>{t("settings.rules.ocrLanguages")}</Label>
                <Input
                  value={settings.ocr_languages}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      ocr_languages: event.target.value,
                    })
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {t("settings.rules.ocrLanguagesHelp")}
                </p>
              </div>
              <NumberField
                label={t("settings.rules.retention")}
                value={settings.retention_days}
                min={1}
                max={3650}
                onChange={(value) => number("retention_days", value)}
              />
              <div className="space-y-2">
                <NumberField
                  label={t("settings.rules.ragMinScore")}
                  value={settings.rag_min_score}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(value) => number("rag_min_score", value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t("settings.rules.ragMinScoreHelp")}
                </p>
              </div>
            </div>
            <div className="mt-5 grid gap-3 rounded-xl border bg-muted/30 p-4 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={settings.ocr_enabled}
                  onChange={() =>
                    setSettings({
                      ...settings,
                      ocr_enabled: !settings.ocr_enabled,
                    })
                  }
                />
                {t("settings.rules.ocrEnabled")}
              </label>
              <label className="flex cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={settings.automatic_responses_enabled}
                  onChange={() =>
                    setSettings({
                      ...settings,
                      automatic_responses_enabled:
                        !settings.automatic_responses_enabled,
                    })
                  }
                />
                {t("settings.rules.autoResponses")}
              </label>
            </div>
            <Button
              className="mt-5"
              disabled={saveSettings.isPending}
              onClick={() => saveSettings.mutate()}
            >
              <Save />
              {t("settings.rules.save")}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
