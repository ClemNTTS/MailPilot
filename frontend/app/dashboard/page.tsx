"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  Bot,
  FileCheck2,
  FileStack,
  HardDrive,
  Mail,
  TriangleAlert,
} from "lucide-react";
import { apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type Metrics = {
  by_status: Record<string, number>;
  total: number;
  human_review_rate: number;
  pipeline: {
    executions: number;
    failed_executions: number;
    steps: number;
    failed_steps: number;
    error_rate: number;
    average_latency_ms: number;
    extraction_success_rate: number;
  };
  ai: {
    tokens: number;
    estimated_cost: number;
    cost_by_case: Record<string, number>;
    cost_by_type: Record<string, number>;
  };
  files: { count: number; bytes: number; quarantined: number };
  reviews: { total: number; open: number };
  mailboxes: Array<{
    id: string;
    name: string;
    status: string;
    last_sync_at?: string;
    last_uid_processed?: number;
  }>;
};

const statusVariant = (status: string) =>
  status === "connected"
    ? "success"
    : status === "failed"
      ? "destructive"
      : "warning";

export default function Dashboard() {
  const query = useQuery({
    queryKey: ["metrics"],
    queryFn: () => apiJson<Metrics>("/api/v1/metrics"),
    refetchInterval: 30_000,
  });
  const data = query.data;
  const stats = [
    {
      label: "Dossiers reçus",
      value: data?.total,
      detail: "Tous statuts",
      icon: FileStack,
      tone: "bg-blue-50 text-blue-700",
    },
    {
      label: "À valider",
      value: data?.by_status.human_review ?? 0,
      detail: "Décision humaine",
      icon: FileCheck2,
      tone: "bg-amber-50 text-amber-700",
    },
    {
      label: "Incomplets",
      value: data?.by_status.incomplete ?? 0,
      detail: "Information attendue",
      icon: TriangleAlert,
      tone: "bg-orange-50 text-orange-700",
    },
    {
      label: "Traitements",
      value: data?.pipeline.executions,
      detail: "Exécutions du pipeline",
      icon: Activity,
      tone: "bg-emerald-50 text-emerald-700",
    },
  ];
  return (
    <div className="relative isolate">
      <div className="relative z-10">
        <PageHeader
          eyebrow="Vue d’ensemble"
          title="Tableau de bord"
          description="Suivez les dossiers, les automatisations et les coûts IA en temps réel."
          actions={
            <Button asChild variant="outline">
              <Link href="/cases">
                Voir les dossiers <ArrowRight />
              </Link>
            </Button>
          }
        />
        {query.isError && (
          <Alert className="mb-5 border-red-200 bg-red-50">
            <AlertTitle>Métriques indisponibles</AlertTitle>
            <AlertDescription>
              {query.error instanceof Error
                ? query.error.message
                : "Réessayez dans quelques instants."}
            </AlertDescription>
          </Alert>
        )}
        <section className="mb-5 grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
          {stats.map(({ label, value, detail, icon: Icon, tone }) => (
            <Card
              key={label}
              className="border-white/80 bg-white/80 shadow-lg shadow-blue-950/5 backdrop-blur-xl"
            >
              <CardContent className="flex items-start justify-between gap-4 p-5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-muted-foreground">
                    {label}
                  </p>
                  {query.isLoading ? (
                    <Skeleton className="mt-3 h-9 w-20" />
                  ) : (
                    <p className="mt-2 text-3xl font-bold tracking-tight">
                      {value ?? 0}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                </div>
                <span
                  className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${tone}`}
                  aria-hidden="true"
                >
                  <Icon className="block size-5 shrink-0" />
                </span>
              </CardContent>
            </Card>
          ))}
        </section>
        <section className="mb-5 grid grid-cols-2 gap-5 max-xl:grid-cols-1">
          <Card className="border-white/80 bg-white/80 shadow-lg shadow-blue-950/5 backdrop-blur-xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span
                  className="flex size-5 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <Activity className="block size-4 text-primary" />
                </span>
                Fiabilité du pipeline
              </CardTitle>
              <CardDescription>
                Qualité et performance des traitements asynchrones.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              {[
                [
                  "Extractions réussies",
                  `${data?.pipeline.extraction_success_rate ?? 0}%`,
                ],
                ["Étapes en erreur", `${data?.pipeline.error_rate ?? 0}%`],
                [
                  "Latence moyenne",
                  `${Math.round(data?.pipeline.average_latency_ms ?? 0)} ms`,
                ],
                ["Revue humaine", `${data?.human_review_rate ?? 0}%`],
              ].map(([label, value]) => (
                <div className="rounded-lg border bg-muted/35 p-4" key={label}>
                  <p className="text-xl font-bold">{value}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card className="border-white/80 bg-white/80 shadow-lg shadow-blue-950/5 backdrop-blur-xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span
                  className="flex size-5 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <Bot className="block size-4 text-primary" />
                </span>
                IA et stockage
              </CardTitle>
              <CardDescription>
                Consommation observée sur l’organisation.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              {[
                ["Tokens", (data?.ai.tokens ?? 0).toLocaleString("fr-FR")],
                [
                  "Coût estimé",
                  `${(data?.ai.estimated_cost ?? 0).toFixed(4)} €`,
                ],
                ["Pièces jointes", String(data?.files.count ?? 0)],
                [
                  "Volume",
                  `${((data?.files.bytes ?? 0) / 1024 / 1024).toFixed(2)} Mo`,
                ],
              ].map(([label, value]) => (
                <div className="rounded-lg border bg-muted/35 p-4" key={label}>
                  <p className="text-xl font-bold">{value}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{label}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
        <Card className="border-white/80 bg-white/80 shadow-lg shadow-blue-950/5 backdrop-blur-xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span
                className="flex size-5 shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                <Mail className="block size-4 text-primary" />
              </span>
              Boîtes et synchronisation
            </CardTitle>
            <CardDescription>
              État des connexions et dernière activité IMAP.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {data?.mailboxes.map((mailbox) => (
              <Link
                href="/mailboxes"
                className="flex items-center justify-between gap-4 rounded-lg px-3 py-3 transition-colors hover:bg-muted/60"
                key={mailbox.id}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{mailbox.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Dernier UID {mailbox.last_uid_processed ?? "—"} ·{" "}
                    {mailbox.last_sync_at
                      ? new Date(mailbox.last_sync_at).toLocaleString("fr-FR")
                      : "jamais synchronisée"}
                  </p>
                </div>
                <Badge variant={statusVariant(mailbox.status)}>
                  {mailbox.status}
                </Badge>
              </Link>
            ))}
            {data && !data.mailboxes.length && (
              <div className="grid place-items-center rounded-lg border border-dashed py-10 text-center">
                <HardDrive className="mb-3 size-8 text-muted-foreground" />
                <p className="font-medium">Aucune boîte configurée</p>
                <p className="text-sm text-muted-foreground">
                  Ajoutez une connexion IMAP pour démarrer.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
