"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FlaskConical,
  Save,
  Trash2,
} from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";

type Step = {
  title: string;
  text: string;
  copy?: "redirect_uri" | "permissions";
};
type OAuthApp = {
  provider: "gmail" | "microsoft";
  label: string;
  configured: boolean;
  source: "organization" | "environment" | "none";
  client_id: string;
  has_secret: boolean;
  secret_expires_on: string | null;
  secret_days_left: number | null;
  tenant: string | null;
  redirect_uri: string;
  console_label: string;
  console_url: string;
  who: string;
  permissions: string[];
  steps: Step[];
  notice: string | null;
};
type Notice = { ok: boolean; text: string };

const WORDS = {
  microsoft: {
    id: "ID d’application (client)",
    secret: "Valeur du secret client",
    tenant: "ID de l’annuaire (locataire)",
  },
  gmail: { id: "ID client", secret: "Code secret du client", tenant: "" },
};

function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md border bg-muted px-2 py-1.5 text-xs">
        {value}
      </code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Copier ${value}`}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? (
          <Check data-icon="inline-start" />
        ) : (
          <Copy data-icon="inline-start" />
        )}
        {copied ? "Copié" : "Copier"}
      </Button>
    </div>
  );
}

function AppSetup({ app }: { app: OAuthApp }) {
  const queryClient = useQueryClient();
  const words = WORDS[app.provider];
  const microsoft = app.provider === "microsoft";
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(app.client_id);
  const [secret, setSecret] = useState("");
  const [tenant, setTenant] = useState("");
  const [expiresOn, setExpiresOn] = useState(app.secret_expires_on ?? "");
  const [notice, setNotice] = useState<Notice>();

  useEffect(() => {
    setClientId(app.client_id);
    setTenant(app.tenant && app.tenant !== "common" ? app.tenant : "");
    setExpiresOn(app.secret_expires_on ?? "");
  }, [app.client_id, app.tenant, app.secret_expires_on]);

  const send = <T,>(path: string, method: string) =>
    apiJson<T>(`/api/v1/settings/oauth/${app.provider}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body:
        method === "DELETE"
          ? undefined
          : JSON.stringify({
              client_id: clientId.trim(),
              client_secret: secret.trim() || undefined,
              tenant: microsoft ? tenant.trim() || undefined : undefined,
              secret_expires_on: microsoft ? expiresOn || null : null,
            }),
    });
  const fail = (error: Error) => setNotice({ ok: false, text: error.message });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["settings", "oauth"] });
    await queryClient.invalidateQueries({ queryKey: ["mail-providers"] });
  };

  const test = useMutation({
    mutationFn: () => send<{ ok: boolean; message: string }>("/test", "POST"),
    onSuccess: (data) => setNotice({ ok: data.ok, text: data.message }),
    onError: fail,
  });
  const save = useMutation({
    mutationFn: () => send<OAuthApp>("", "PUT"),
    onSuccess: async () => {
      setSecret("");
      setNotice({
        ok: true,
        text: "Enregistré. Le bouton de connexion est maintenant proposé dans Boîtes e-mail.",
      });
      await refresh();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => send<OAuthApp>("", "DELETE"),
    onSuccess: async () => {
      setSecret("");
      setNotice({ ok: true, text: "Application retirée." });
      await refresh();
    },
    onError: fail,
  });

  const saved = app.source === "organization";
  const complete =
    clientId.trim().length >= 3 &&
    (secret.trim() || app.has_secret) &&
    (!microsoft || tenant.trim());
  const busy = test.isPending || save.isPending || remove.isPending;
  const field = (name: string) => `oauth-${app.provider}-${name}`;

  return (
    <li className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderLogo
          provider={microsoft ? "microsoft" : "google_workspace"}
          label={app.label}
          className="size-9"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{app.label}</span>
          <span className="text-sm text-muted-foreground">
            {app.source === "environment"
              ? "Réglée dans la configuration du serveur."
              : app.configured
                ? "Le bouton de connexion est proposé dans Boîtes e-mail."
                : "Non préparée : la connexion en un clic n’est pas proposée."}
          </span>
        </div>
        {app.secret_days_left !== null && app.secret_days_left <= 30 && (
          <Badge
            variant={app.secret_days_left <= 7 ? "destructive" : "warning"}
          >
            {app.secret_days_left < 0
              ? "Secret expiré"
              : app.secret_days_left === 0
                ? "Secret expire aujourd’hui"
                : `Secret expire dans ${app.secret_days_left} j`}
          </Badge>
        )}
        <Badge variant={app.configured ? "default" : "secondary"}>
          {app.configured ? "Prête" : "À préparer"}
        </Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown
            data-icon="inline-start"
            className={open ? "rotate-180" : undefined}
          />
          {app.configured ? "Modifier" : "Préparer"}
        </Button>
      </div>

      {open && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
            <p className="text-sm text-muted-foreground">{app.who}</p>
            <Button asChild variant="outline" size="sm">
              <a href={app.console_url} target="_blank" rel="noreferrer">
                <ExternalLink data-icon="inline-start" />
                {app.console_label}
              </a>
            </Button>
          </div>

          <ol className="flex flex-col gap-4">
            {app.steps.map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-sm font-medium">{step.title}</p>
                  <p className="text-sm text-muted-foreground">{step.text}</p>
                  {step.copy === "redirect_uri" && (
                    <CopyValue value={app.redirect_uri} />
                  )}
                  {step.copy === "permissions" && (
                    <div className="flex flex-col gap-1.5">
                      {app.permissions.map((permission) => (
                        <CopyValue key={permission} value={permission} />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {app.notice && (
            <Alert>
              <AlertDescription>{app.notice}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor={field("id")}>{words.id}</Label>
              <Input
                id={field("id")}
                autoComplete="off"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
              />
            </div>
            {microsoft && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field("tenant")}>{words.tenant}</Label>
                <Input
                  id={field("tenant")}
                  autoComplete="off"
                  value={tenant}
                  onChange={(event) => setTenant(event.target.value)}
                />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor={field("secret")}>{words.secret}</Label>
              <Input
                id={field("secret")}
                type="password"
                autoComplete="off"
                value={secret}
                placeholder={
                  app.has_secret
                    ? "Secret enregistré — vide pour le conserver"
                    : ""
                }
                onChange={(event) => setSecret(event.target.value)}
              />
            </div>
            {microsoft && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={field("expires")}>
                  Date de fin du secret (facultatif)
                </Label>
                <Input
                  id={field("expires")}
                  type="date"
                  value={expiresOn}
                  onChange={(event) => setExpiresOn(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Microsoft l’affiche dans la colonne « Expire le ». MailPilot
                  vous préviendra un mois avant, dans « À traiter » : ce
                  jour-là, les boîtes Microsoft cessent d’être relevées.
                </p>
              </div>
            )}
          </div>

          {notice && (
            <Alert
              variant={notice.ok ? "default" : "destructive"}
              role="status"
            >
              <AlertDescription>{notice.text}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!complete || busy}
              onClick={() => save.mutate()}
            >
              {save.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              Enregistrer
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!complete || busy}
              onClick={() => test.mutate()}
            >
              {test.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <FlaskConical data-icon="inline-start" />
              )}
              Vérifier
            </Button>
            {saved && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      `Retirer l’application ${app.label} ? Les boîtes déjà connectées par ce moyen devront être reconnectées.`,
                    )
                  )
                    remove.mutate();
                }}
              >
                <Trash2 data-icon="inline-start" />
                Retirer
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function OAuthAppsCard() {
  const remote = useQuery({
    queryKey: ["settings", "oauth"],
    queryFn: () => apiJson<OAuthApp[]>("/api/v1/settings/oauth"),
    retry: false,
  });
  if (!remote.data) return null;
  return (
    <Card id="connexions">
      <CardHeader>
        <CardTitle>Connexion Google et Microsoft</CardTitle>
        <CardDescription>
          Une préparation unique, faite par l’informatique : ensuite, chacun
          connecte sa boîte en cliquant sur « Se connecter », sans mot de passe
          à créer ni réglage technique.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y rounded-lg border">
          {remote.data.map((app) => (
            <AppSetup key={app.provider} app={app} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
