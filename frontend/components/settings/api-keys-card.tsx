"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus } from "lucide-react";
import { FormEvent, useState } from "react";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  scope: "read" | "write";
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  active: boolean;
};

const day = (value: string | null) =>
  value ? new Date(`${value}Z`).toLocaleDateString("fr-FR") : "—";

export function ApiKeysCard() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [scope, setScope] = useState("read");
  const [expiry, setExpiry] = useState("365");
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();
  const keys = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => apiJson<{ items: ApiKey[] }>("/api/v1/api-keys"),
    retry: false,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["api-keys"] });
  const create = useMutation({
    mutationFn: () =>
      apiJson<ApiKey & { key: string }>("/api/v1/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          scope,
          expires_in_days: expiry ? Number(expiry) : null,
        }),
      }),
    onSuccess: async (body) => {
      setCreated(body.key);
      setName("");
      setError(undefined);
      await refresh();
    },
    onError: (failure: Error) => setError(failure.message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (failure: Error) => setError(failure.message),
  });

  if (keys.isError || !keys.data) return null;
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <KeyRound />
        </div>
        <div>
          <CardTitle>Clés d’API</CardTitle>
          <CardDescription>
            Pour qu’un autre logiciel lise ou pilote les dossiers. À envoyer
            dans l’en-tête <code>Authorization: Bearer …</code>
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto_auto]"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key-name">Nom</Label>
            <Input
              id="api-key-name"
              required
              minLength={2}
              maxLength={120}
              value={name}
              placeholder="ERP comptable"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key-scope">Droits</Label>
            <NativeSelect
              id="api-key-scope"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="read">Lecture seule</option>
              <option value="write">Lecture et écriture</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key-expiry">Expiration</Label>
            <NativeSelect
              id="api-key-expiry"
              value={expiry}
              onChange={(event) => setExpiry(event.target.value)}
            >
              <option value="30">30 jours</option>
              <option value="90">90 jours</option>
              <option value="365">1 an</option>
              <option value="">Jamais</option>
            </NativeSelect>
          </div>
          <Button disabled={create.isPending}>
            <Plus data-icon="inline-start" />
            Créer
          </Button>
        </form>
        {created && (
          <Alert>
            <AlertDescription className="flex flex-col gap-2">
              <span>
                Copiez cette clé maintenant : elle ne sera plus jamais affichée.
              </span>
              <span className="flex items-center gap-2">
                <code className="break-all rounded bg-muted px-2 py-1 text-sm">
                  {created}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => navigator.clipboard.writeText(created)}
                >
                  <Copy data-icon="inline-start" />
                  Copier
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setCreated(undefined)}
                >
                  C’est noté
                </Button>
              </span>
            </AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {keys.data.items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nom</TableHead>
                <TableHead>Clé</TableHead>
                <TableHead>Droits</TableHead>
                <TableHead>Dernier usage</TableHead>
                <TableHead>Expire le</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.data.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.name}</TableCell>
                  <TableCell>
                    <code>{item.prefix}…</code>
                  </TableCell>
                  <TableCell>
                    {item.scope === "read" ? "Lecture" : "Lecture et écriture"}
                  </TableCell>
                  <TableCell>{day(item.last_used_at)}</TableCell>
                  <TableCell>{day(item.expires_at)}</TableCell>
                  <TableCell className="text-right">
                    {item.active ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={revoke.isPending}
                        onClick={() => revoke.mutate(item.id)}
                      >
                        Révoquer
                      </Button>
                    ) : (
                      <Badge variant="secondary">Inactive</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
