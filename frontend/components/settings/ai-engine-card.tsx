"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Download, FlaskConical, RefreshCw, Save } from "lucide-react";
import { useEffect, useState } from "react";

import { apiJson } from "@/app/api";
import { ProviderLogo } from "@/components/provider-logo";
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
import { NativeSelect } from "@/components/ui/select-native";
import { Spinner } from "@/components/ui/spinner";

type Provider = {
  id: string;
  label: string;
  local: boolean;
  needs_key: boolean;
  custom_url: boolean;
  base_url: string;
};
type Current = {
  provider: string;
  base_url: string;
  model: string;
  label: string;
  usable: boolean;
  source: "organization" | "environment";
  has_api_key: boolean;
  locked_by_environment: boolean;
  stored_provider: string | null;
};
type Pull = { model: string; status: string; detail: string } | null;
type AISettings = {
  current: Current;
  providers: Provider[];
  local_suggestions: { name: string; size_gb: number; note: string }[];
  pull: Pull;
};
type Model = { id: string; size_gb?: number };
type Check = { understood: boolean; answer: string; duration_ms: number };

export function AIEngineCard() {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();

  const remote = useQuery({
    queryKey: ["settings", "ai"],
    queryFn: () => apiJson<AISettings>("/api/v1/settings/ai"),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.pull?.status === "running" ? 5000 : false,
  });
  const current = remote.data?.current;
  const stored = current?.stored_provider;
  useEffect(() => {
    if (!current) return;
    const known = remote.data?.providers.some(
      (item) => item.id === current.provider,
    );
    setProvider(known ? current.provider : "");
    setBaseUrl(known ? current.base_url : "");
    setModel(known ? current.model : "");
    // Only when the saved engine changes, not on each status refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.provider, current?.model, current?.base_url]);

  const selected = remote.data?.providers.find((item) => item.id === provider);
  const keyOnFile = Boolean(
    current?.has_api_key &&
    (stored === provider || (!stored && current.provider === provider)),
  );
  const body = () => ({
    provider,
    base_url: selected?.custom_url ? baseUrl || undefined : undefined,
    api_key: apiKey || undefined,
    model: model || undefined,
  });
  const post = <T,>(path: string, payload: unknown, method = "POST") =>
    apiJson<T>(`/api/v1/settings/ai${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  const fail = (error: Error) => setNotice({ ok: false, text: error.message });

  const models = useMutation({
    mutationFn: () => post<{ models: Model[] }>("/models", body()),
    onSuccess: (data) => {
      setNotice(undefined);
      if (!data.models.some((item) => item.id === model))
        setModel(data.models[0]?.id ?? "");
    },
    onError: fail,
  });
  const test = useMutation({
    mutationFn: () => post<Check>("/test", body()),
    onSuccess: (data) =>
      setNotice({
        ok: data.understood,
        text: data.understood
          ? `Le modèle a répondu correctement en ${(data.duration_ms / 1000).toFixed(1)} s.`
          : "Le modèle répond, mais s’est trompé sur un cas simple : choisissez-en un autre.",
      }),
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (reset: boolean) =>
      post<{ current: Current }>(
        "",
        reset ? { provider: null } : body(),
        "PUT",
      ),
    onSuccess: async () => {
      setApiKey("");
      setNotice({ ok: true, text: "Moteur d’IA enregistré." });
      await queryClient.invalidateQueries({ queryKey: ["settings", "ai"] });
    },
    onError: fail,
  });
  const pull = useMutation({
    mutationFn: (name: string) =>
      post<{ pull: Pull }>("/local-models", {
        model: name,
        base_url: baseUrl || undefined,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["settings", "ai"] }),
    onError: fail,
  });

  const pulling = remote.data?.pull?.status === "running";
  const pullStatus = remote.data?.pull;
  useEffect(() => {
    if (pullStatus?.status === "done" && selected?.local) models.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pullStatus?.status, pullStatus?.model]);

  if (remote.isError || !remote.data || !current) return null;
  const installed = new Set((models.data?.models ?? []).map((item) => item.id));
  const ready =
    Boolean(provider) &&
    (!selected?.needs_key || Boolean(apiKey) || keyOnFile) &&
    (!selected?.custom_url || Boolean(baseUrl));

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Bot />
        </div>
        <div className="flex-1">
          <CardTitle>Moteur d’IA</CardTitle>
          <CardDescription>
            Service hébergé au format OpenAI ou modèle local. La clé est
            chiffrée et n’est jamais renvoyée au navigateur.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {current.usable && (
            <ProviderLogo provider={current.provider} label={current.label} />
          )}
          <Badge variant={current.usable ? "success" : "secondary"}>
            {current.label}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {current.locked_by_environment && (
          <Alert>
            <AlertDescription>
              Cette installation est réglée sur le mode sans IA
              (EXTRACTION_PROVIDER=deterministic) : le choix ci-dessous ne
              s’appliquera qu’une fois ce réglage retiré.
            </AlertDescription>
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="ai-provider">Fournisseur</Label>
            <div className="flex items-center gap-2">
              {selected && (
                <ProviderLogo
                  provider={selected.id}
                  label={selected.label}
                  className="size-9"
                />
              )}
              <div className="min-w-0 flex-1">
                <NativeSelect
                  id="ai-provider"
                  value={provider}
                  onChange={(event) => {
                    const next = remote.data.providers.find(
                      (item) => item.id === event.target.value,
                    );
                    setProvider(event.target.value);
                    setBaseUrl(next?.custom_url ? next.base_url : "");
                    setApiKey("");
                    setModel("");
                    setNotice(undefined);
                    models.reset();
                  }}
                >
                  <option value="">Choisir…</option>
                  {remote.data.providers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
          </div>
          {selected?.custom_url && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="ai-base-url">Adresse du service</Label>
              <Input
                id="ai-base-url"
                value={baseUrl}
                placeholder={
                  selected.local
                    ? "http://ollama:11434"
                    : "https://exemple.fr/v1"
                }
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </div>
          )}
          {selected && !selected.local && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="ai-api-key">
                Clé d’API{selected.needs_key ? "" : " (facultative)"}
              </Label>
              <Input
                id="ai-api-key"
                type="password"
                autoComplete="off"
                value={apiKey}
                placeholder={
                  keyOnFile ? "Clé enregistrée — vide pour la conserver" : ""
                }
                onChange={(event) => setApiKey(event.target.value)}
              />
            </div>
          )}
          {selected && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="ai-model">Modèle</Label>
              <div className="flex gap-2">
                <div className="flex-1">
                  {models.data?.models.length ? (
                    <NativeSelect
                      id="ai-model"
                      value={model}
                      onChange={(event) => setModel(event.target.value)}
                    >
                      {models.data.models.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.id}
                          {item.size_gb ? ` · ${item.size_gb} Go` : ""}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    <Input
                      id="ai-model"
                      value={model}
                      placeholder="Chargez la liste ou saisissez un nom"
                      onChange={(event) => setModel(event.target.value)}
                    />
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!ready || models.isPending}
                  onClick={() => models.mutate()}
                >
                  {models.isPending ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <RefreshCw data-icon="inline-start" />
                  )}
                  Lister
                </Button>
              </div>
              {models.data && !models.data.models.length && (
                <p className="text-sm text-muted-foreground">
                  {selected.local
                    ? "Aucun modèle installé : téléchargez-en un ci-dessous."
                    : "Le service ne liste aucun modèle."}
                </p>
              )}
            </div>
          )}
        </div>
        {selected?.local && (
          <div className="flex flex-col gap-2">
            <Label>Modèles locaux proposés</Label>
            <ul className="flex flex-col divide-y rounded-lg border">
              {remote.data.local_suggestions.map((item) => (
                <li
                  key={item.name}
                  className="flex items-center gap-3 px-3 py-2 text-sm"
                >
                  <span className="font-medium">{item.name}</span>
                  <span className="text-muted-foreground">
                    {item.size_gb} Go · {item.note}
                  </span>
                  <span className="ml-auto">
                    {installed.has(item.name) ? (
                      <Badge variant="success">Installé</Badge>
                    ) : pulling && pullStatus?.model === item.name ? (
                      <Badge variant="secondary">
                        <Spinner /> Téléchargement…
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pulling || pull.isPending}
                        onClick={() => pull.mutate(item.name)}
                      >
                        <Download data-icon="inline-start" />
                        Télécharger
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {pullStatus?.status === "failed" && (
              <p className="text-sm text-destructive">
                Téléchargement de {pullStatus.model} échoué
                {pullStatus.detail ? ` : ${pullStatus.detail}` : "."}
              </p>
            )}
          </div>
        )}
        {notice && (
          <Alert variant={notice.ok ? "default" : "destructive"}>
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={!ready || !model || save.isPending}
            onClick={() => save.mutate(false)}
          >
            <Save data-icon="inline-start" />
            Enregistrer
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || !model || test.isPending}
            onClick={() => test.mutate()}
          >
            {test.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <FlaskConical data-icon="inline-start" />
            )}
            Tester
          </Button>
          {current.source === "organization" && (
            <Button
              type="button"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => save.mutate(true)}
            >
              Revenir au réglage de l’installation
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
