"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Building2, KeyRound, Save, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

import { apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

type OperationalSettings = {
  high_confidence_threshold: number;
  human_review_threshold: number;
  max_auto_replies_per_case: number;
  attachment_max_size_mb: number;
  automatic_responses_enabled: boolean;
  ocr_enabled: boolean;
  ocr_languages: string;
  retention_days: number;
};
type SettingsResponse = {
  settings: OperationalSettings;
  mistral_configured: boolean;
};
type Organization = { id: string; name: string; slug: string };
const defaults: OperationalSettings = {
  high_confidence_threshold: 0.9,
  human_review_threshold: 0.7,
  max_auto_replies_per_case: 1,
  attachment_max_size_mb: 15,
  automatic_responses_enabled: true,
  ocr_enabled: true,
  ocr_languages: "fra+eng",
  retention_days: 365,
};

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState(defaults);
  const [organizationName, setOrganizationName] = useState("");
  const [message, setMessage] = useState<string>();
  const remote = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const [body, organization] = await Promise.all([
        apiJson<SettingsResponse>("/api/v1/settings"),
        apiJson<Organization>("/api/v1/organization"),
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
      apiJson<OperationalSettings>("/api/v1/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      }),
    onSuccess: async (body) => {
      setSettings(body);
      setMessage("Paramètres opérationnels enregistrés.");
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const saveOrganization = useMutation({
    mutationFn: () =>
      apiJson<Organization>("/api/v1/organization", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: organizationName }),
      }),
    onSuccess: async () => {
      setMessage("Organisation mise à jour.");
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  const password = useMutation({
    mutationFn: (data: Record<string, FormDataEntryValue>) =>
      apiJson("/api/v1/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      }),
    onSuccess: async () => {
      await apiJson("/api/v1/auth/logout", { method: "POST" });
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
  if (remote.isPending) return <Skeleton className="h-[38rem] rounded-2xl" />;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Paramètres"
        description="Pilotez les seuils de décision, l’automatisation, l’OCR et la conservation des données."
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Building2 />
            </div>
            <CardTitle>Organisation</CardTitle>
            <CardDescription>Nom affiché à vos utilisateurs.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Nom</Label>
              <Input
                value={organizationName}
                onChange={(event) => setOrganizationName(event.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Identifiant : {remote.data?.organization.slug}
            </p>
            <Button
              disabled={
                organizationName.trim().length < 2 || saveOrganization.isPending
              }
              onClick={() => saveOrganization.mutate()}
            >
              <Save />
              Enregistrer
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <KeyRound />
            </div>
            <CardTitle>Mon mot de passe</CardTitle>
            <CardDescription>
              La modification ferme toutes les sessions actives.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                password.mutate(
                  Object.fromEntries(new FormData(event.currentTarget)),
                );
              }}
            >
              <div className="space-y-2">
                <Label>Mot de passe actuel</Label>
                <Input
                  name="current_password"
                  type="password"
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-2">
                <Label>Nouveau mot de passe</Label>
                <Input
                  name="new_password"
                  type="password"
                  required
                  minLength={12}
                />
              </div>
              <Button disabled={password.isPending}>
                Changer le mot de passe
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center gap-4">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Bot />
            </div>
            <div>
              <CardTitle>Fournisseur IA</CardTitle>
              <CardDescription>
                La clé ne quitte jamais le serveur.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <Badge
              variant={
                remote.data?.mistral_configured ? "success" : "destructive"
              }
            >
              {remote.data?.mistral_configured
                ? "Mistral configuré"
                : "Clé Mistral absente"}
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center gap-4">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheck />
            </div>
            <div>
              <CardTitle>Protection des secrets</CardTitle>
              <CardDescription>
                Identifiants de boîtes chiffrés avant stockage.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <Badge variant="success">Chiffrement actif</Badge>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Règles opérationnelles</CardTitle>
          <CardDescription>
            Ces valeurs influencent les décisions prises lors des prochaines
            exécutions du pipeline.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <NumberField
              label="Seuil de confiance élevé"
              value={settings.high_confidence_threshold}
              min={0}
              max={1}
              step={0.05}
              onChange={(value) => number("high_confidence_threshold", value)}
            />
            <NumberField
              label="Seuil de revue humaine"
              value={settings.human_review_threshold}
              min={0}
              max={1}
              step={0.05}
              onChange={(value) => number("human_review_threshold", value)}
            />
            <NumberField
              label="Réponses maximum par dossier"
              value={settings.max_auto_replies_per_case}
              min={0}
              max={10}
              onChange={(value) => number("max_auto_replies_per_case", value)}
            />
            <NumberField
              label="Taille maximale des pièces jointes (Mo)"
              value={settings.attachment_max_size_mb}
              min={1}
              max={100}
              onChange={(value) => number("attachment_max_size_mb", value)}
            />
            <div className="space-y-2">
              <Label>Langues OCR</Label>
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
                Codes Tesseract, par exemple fra+eng.
              </p>
            </div>
            <NumberField
              label="Rétention des données (jours)"
              value={settings.retention_days}
              min={1}
              max={3650}
              onChange={(value) => number("retention_days", value)}
            />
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
              Activer l’OCR des documents scannés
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
              Autoriser les réponses automatiques
            </label>
          </div>
          <Button
            className="mt-5"
            disabled={saveSettings.isPending}
            onClick={() => saveSettings.mutate()}
          >
            <Save />
            Enregistrer les paramètres
          </Button>
        </CardContent>
      </Card>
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
