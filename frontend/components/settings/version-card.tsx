"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpCircle, ExternalLink } from "lucide-react";
import { useState } from "react";

import { apiJson } from "@/app/api";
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
import { Spinner } from "@/components/ui/spinner";

type SelfUpdate = {
  installed: boolean;
  pinned: boolean;
  available: boolean;
  state: "idle" | "running" | "done" | "failed";
  requested: boolean;
  log: string[];
};
type Version = {
  current: string;
  check_enabled: boolean;
  latest: string | null;
  update_available: boolean;
  release_url: string | null;
  commands: string[];
  self_update: SelfUpdate;
};

export function VersionCard() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const version = useQuery({
    queryKey: ["system", "version"],
    queryFn: () => apiJson<Version>("/api/v1/system/version"),
    // The API restarts during an update: keep asking instead of giving up.
    retry: 20,
    retryDelay: 3000,
    refetchInterval: (query) => {
      const update = query.state.data?.self_update;
      return update?.state === "running" || update?.requested ? 4000 : false;
    },
  });
  const update = useMutation({
    mutationFn: () =>
      apiJson<{ self_update: SelfUpdate }>("/api/v1/system/update", {
        method: "POST",
      }),
    onSuccess: async () => {
      setError(undefined);
      setConfirming(false);
      await queryClient.invalidateQueries({ queryKey: ["system", "version"] });
    },
    onError: (failure: Error) => setError(failure.message),
  });
  if (!version.data) return null;
  const data = version.data;
  const self = data.self_update;
  const busy = self.state === "running" || self.requested;
  return (
    <Card id="version" className="scroll-mt-20">
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ArrowUpCircle />
        </div>
        <div className="flex-1">
          <CardTitle>Version {data.current}</CardTitle>
          <CardDescription>
            {!data.check_enabled
              ? "La vérification des nouvelles versions est désactivée sur cette installation."
              : data.update_available
                ? "Une nouvelle version est publiée."
                : data.latest
                  ? "Cette installation est à jour."
                  : "Dernière version publiée inconnue : le serveur n’a pas pu joindre GitHub."}
          </CardDescription>
        </div>
        {data.update_available && (
          <Badge variant="secondary">Version {data.latest} disponible</Badge>
        )}
      </CardHeader>
      {(data.update_available || self.state !== "idle" || busy) && (
        <CardContent className="flex flex-col gap-3">
          {busy && (
            <Alert>
              <AlertDescription className="flex items-center gap-2">
                <Spinner /> Mise à jour en cours. L’application redémarre :
                cette page peut cesser de répondre une minute.
              </AlertDescription>
            </Alert>
          )}
          {!busy && self.state === "done" && (
            <Alert>
              <AlertDescription>
                Dernière mise à jour terminée. Version en service :{" "}
                {data.current}.
              </AlertDescription>
            </Alert>
          )}
          {!busy && self.state === "failed" && (
            <Alert variant="destructive">
              <AlertDescription>
                La dernière mise à jour a échoué. La base a été sauvegardée
                avant toute modification.
              </AlertDescription>
            </Alert>
          )}
          {self.log.length > 0 && (busy || self.state === "failed") && (
            <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs">
              {self.log.join("\n")}
            </pre>
          )}
          {data.update_available && !busy && self.available && (
            <div className="flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <span className="text-sm">
                    La base est sauvegardée, puis l’application redémarre
                    (environ une minute d’interruption).
                  </span>
                  <Button
                    type="button"
                    disabled={update.isPending}
                    onClick={() => update.mutate()}
                  >
                    Confirmer la mise à jour
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setConfirming(false)}
                  >
                    Annuler
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={() => setConfirming(true)}>
                  <ArrowUpCircle data-icon="inline-start" />
                  Mettre à jour vers {data.latest}
                </Button>
              )}
            </div>
          )}
          {data.update_available && !busy && !self.available && (
            <>
              <p className="text-sm text-muted-foreground">
                {self.pinned
                  ? "La version est fixée par MAILPILOT_VERSION : changez-la dans .env sur le serveur, puis lancez :"
                  : "La mise à jour depuis l’application n’est pas activée (profil « self-update »). Sur le serveur :"}
              </p>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm">
                {data.commands.join("\n")}
              </pre>
            </>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {data.release_url && data.update_available && (
            <a
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
              href={data.release_url}
              target="_blank"
              rel="noreferrer"
            >
              Notes de version
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </CardContent>
      )}
    </Card>
  );
}
