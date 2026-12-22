"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus } from "lucide-react";
import { FormEvent, useState } from "react";
import { useLocale, useTranslations } from "use-intl";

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
import { intlLocale } from "@/lib/i18n";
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

export function ApiKeysCard() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const day = (value: string | null) =>
    value ? new Date(`${value}Z`).toLocaleDateString(locale) : "—";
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
          <CardTitle>{t("settings.apiKeys.title")}</CardTitle>
          <CardDescription>
            {t.rich("settings.apiKeys.description", {
              code: (chunks) => <code>{chunks}</code>,
            })}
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
            <Label htmlFor="api-key-name">{t("common.name")}</Label>
            <Input
              id="api-key-name"
              required
              minLength={2}
              maxLength={120}
              value={name}
              placeholder={t("settings.apiKeys.namePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key-scope">{t("settings.apiKeys.scope")}</Label>
            <NativeSelect
              id="api-key-scope"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="read">{t("settings.apiKeys.readOnly")}</option>
              <option value="write">{t("settings.apiKeys.readWrite")}</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key-expiry">
              {t("settings.apiKeys.expiry")}
            </Label>
            <NativeSelect
              id="api-key-expiry"
              value={expiry}
              onChange={(event) => setExpiry(event.target.value)}
            >
              <option value="30">
                {t("settings.apiKeys.days", { count: 30 })}
              </option>
              <option value="90">
                {t("settings.apiKeys.days", { count: 90 })}
              </option>
              <option value="365">{t("settings.apiKeys.oneYear")}</option>
              <option value="">{t("settings.apiKeys.never")}</option>
            </NativeSelect>
          </div>
          <Button disabled={create.isPending}>
            <Plus data-icon="inline-start" />
            {t("common.create")}
          </Button>
        </form>
        {created && (
          <Alert>
            <AlertDescription className="flex flex-col gap-2">
              <span>{t("settings.apiKeys.copyNow")}</span>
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
                  {t("common.copy")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setCreated(undefined)}
                >
                  {t("settings.apiKeys.noted")}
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
                <TableHead>{t("common.name")}</TableHead>
                <TableHead>{t("settings.apiKeys.columns.key")}</TableHead>
                <TableHead>{t("settings.apiKeys.scope")}</TableHead>
                <TableHead>{t("settings.apiKeys.columns.lastUsed")}</TableHead>
                <TableHead>{t("settings.apiKeys.columns.expiresOn")}</TableHead>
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
                    {item.scope === "read"
                      ? t("settings.apiKeys.read")
                      : t("settings.apiKeys.readWrite")}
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
                        {t("settings.apiKeys.revoke")}
                      </Button>
                    ) : (
                      <Badge variant="secondary">
                        {t("settings.apiKeys.inactive")}
                      </Badge>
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
