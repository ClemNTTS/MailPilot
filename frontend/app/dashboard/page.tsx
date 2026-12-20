"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleAlert,
  FileCheck2,
  FileStack,
  Inbox,
  Sparkles,
  Wallet,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { cn } from "cn";

import { apiJson } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { settledStatuses, statusLabel } from "@/lib/case-status";

type Metrics = {
  activity?: Array<{ date: string; received: number; settled: number }>;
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
  /** `cost_known` is false when the engine has no configured price. */
  ai: { tokens: number; estimated_cost: number; cost_known?: boolean };
  files: { count: number; bytes: number; quarantined: number };
  reviews: { total: number; open: number };
  mailboxes: Array<{
    id: string;
    name: string;
    status: string;
    send_only?: boolean;
    last_sync_at?: string;
    last_uid_processed?: number;
  }>;
};

const mailboxStatus: Record<
  string,
  { label: string; tone: "success" | "destructive" | "warning" }
> = {
  connected: { label: "Connectée", tone: "success" },
  failed: { label: "En échec", tone: "destructive" },
  pending: { label: "En attente", tone: "warning" },
};

const activityConfig = {
  received: { label: "Dossiers reçus", color: "var(--chart-1)" },
} satisfies ChartConfig;

const number = new Intl.NumberFormat("fr-FR");
const dayLabel = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
});
const dayLong = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

function percent(part: number, whole: number): number {
  return whole ? Math.round((100 * part) / whole) : 0;
}

function Kpi({
  label,
  value,
  detail,
  icon: Icon,
  loading,
  href,
  unavailable = false,
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
  href?: string;
  /** The value is a "not available" notice, not a figure. */
  unavailable?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon className="size-4" />
          {label}
        </CardDescription>
        <CardTitle
          className={cn(
            "font-semibold tabular-nums",
            unavailable
              ? "text-xl leading-9 text-muted-foreground"
              : "text-3xl",
          )}
        >
          {loading ? <Skeleton className="h-9 w-20" /> : value}
        </CardTitle>
        {href && (
          <CardAction>
            <Button asChild variant="ghost" size="icon-sm">
              <Link href={href} aria-label={`Ouvrir : ${label}`}>
                <ArrowRight />
              </Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">
        {detail}
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0">
      <dt className="text-sm text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export default function Dashboard() {
  const query = useQuery({
    queryKey: ["metrics"],
    queryFn: () => apiJson<Metrics>("/api/v1/metrics"),
    refetchInterval: 30_000,
  });
  const data = query.data;
  const loading = query.isLoading;
  const total = data?.total ?? 0;
  const settled = settledStatuses.reduce(
    (sum, status) => sum + (data?.by_status[status] ?? 0),
    0,
  );
  const activity = data?.activity ?? [];
  const receivedOverPeriod = activity.reduce(
    (sum, day) => sum + day.received,
    0,
  );
  const statuses = Object.entries(data?.by_status ?? {}).sort(
    (left, right) => right[1] - left[1],
  );
  const largestStatus = statuses[0]?.[1] ?? 0;
  const costPerCase = total ? (data?.ai.estimated_cost ?? 0) / total : 0;
  // Older API versions do not send the flag: a cost was always computed then.
  const costKnown = data?.ai.cost_known ?? true;
  const tokens = `${number.format(data?.ai.tokens ?? 0)} tokens consommés`;

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        description="Suivez les dossiers, l’automatisation et les coûts IA de votre organisation."
        actions={
          <Button asChild variant="outline">
            <Link href="/cases">
              Voir les dossiers
              <ArrowRight data-icon="inline-end" />
            </Link>
          </Button>
        }
      />
      {query.isError && (
        <Alert variant="destructive" className="mb-5">
          <CircleAlert />
          <AlertTitle>Métriques indisponibles</AlertTitle>
          <AlertDescription>
            {query.error instanceof Error
              ? query.error.message
              : "Réessayez dans quelques instants."}
          </AlertDescription>
        </Alert>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Dossiers reçus"
          value={number.format(total)}
          detail="Tous statuts confondus"
          icon={FileStack}
          loading={loading}
          href="/cases"
        />
        <Kpi
          label="Traités sans intervention"
          value={`${percent(settled, total)} %`}
          detail={`${number.format(settled)} dossier(s) complets ou approuvés`}
          icon={Sparkles}
          loading={loading}
        />
        <Kpi
          label="Dossiers à valider"
          value={number.format(data?.reviews.open ?? 0)}
          detail={`${data?.human_review_rate ?? 0} % des dossiers passent par « À valider »`}
          icon={FileCheck2}
          loading={loading}
          href="/reviews"
        />
        <Kpi
          label="Coût IA par dossier"
          value={costKnown ? `${costPerCase.toFixed(4)} €` : "Non renseigné"}
          detail={
            costKnown ? tokens : `${tokens} · tarif du moteur non configuré`
          }
          icon={Wallet}
          loading={loading}
          unavailable={!costKnown}
        />
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Dossiers reçus</CardTitle>
            <CardDescription>
              {number.format(receivedOverPeriod)} sur les{" "}
              {activity.length || 14} derniers jours
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-56 w-full" />
            ) : receivedOverPeriod === 0 ? (
              <Empty className="h-56">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Inbox />
                  </EmptyMedia>
                  <EmptyTitle>Aucun dossier sur la période</EmptyTitle>
                  <EmptyDescription>
                    Les dossiers apparaîtront ici dès la première
                    synchronisation d’une boîte e-mail.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ChartContainer config={activityConfig} className="h-56 w-full">
                <BarChart
                  accessibilityLayer
                  data={activity}
                  margin={{ left: 0, right: 8, top: 8 }}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={24}
                    tickFormatter={(value: string) =>
                      dayLabel.format(new Date(value))
                    }
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={28}
                  />
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(value) =>
                          dayLong.format(new Date(String(value)))
                        }
                      />
                    }
                  />
                  <Bar
                    dataKey="received"
                    fill="var(--color-received)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Répartition par statut</CardTitle>
            <CardDescription>État actuel de tous les dossiers</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-56 w-full" />
            ) : statuses.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Aucun dossier pour le moment.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {statuses.map(([status, count]) => (
                  <li key={status}>
                    <Link
                      href={`/cases?status=${status}`}
                      className="group flex flex-col gap-1.5"
                    >
                      <span className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="group-hover:underline">
                          {statusLabel(status)}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {number.format(count)} · {percent(count, total)} %
                        </span>
                      </span>
                      <span className="block h-2 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full rounded-full bg-chart-1"
                          style={{
                            width: `${percent(count, largestStatus)}%`,
                          }}
                        />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Fiabilité du pipeline</CardTitle>
            <CardDescription>
              {number.format(data?.pipeline.executions ?? 0)} exécution(s),{" "}
              {number.format(data?.pipeline.steps ?? 0)} étape(s)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl>
              <Stat
                label="Extractions réussies"
                value={`${data?.pipeline.extraction_success_rate ?? 0} %`}
              />
              <Stat
                label="Étapes en erreur"
                value={`${data?.pipeline.error_rate ?? 0} %`}
              />
              <Stat
                label="Durée moyenne d’une étape"
                value={`${Math.round(data?.pipeline.average_latency_ms ?? 0)} ms`}
              />
              <Stat
                label="Exécutions en échec"
                value={number.format(data?.pipeline.failed_executions ?? 0)}
              />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pièces jointes</CardTitle>
            <CardDescription>Fichiers reçus et contrôlés</CardDescription>
          </CardHeader>
          <CardContent>
            <dl>
              <Stat
                label="Fichiers"
                value={number.format(data?.files.count ?? 0)}
              />
              <Stat
                label="Volume stocké"
                value={`${((data?.files.bytes ?? 0) / 1024 / 1024).toFixed(2)} Mo`}
              />
              <Stat
                label="En quarantaine"
                value={number.format(data?.files.quarantined ?? 0)}
              />
              <Stat
                label="Coût IA total"
                value={
                  costKnown
                    ? `${(data?.ai.estimated_cost ?? 0).toFixed(4)} €`
                    : "Non renseigné"
                }
                hint={costKnown ? undefined : "Tarif du moteur non configuré"}
              />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Boîtes e-mail</CardTitle>
            <CardDescription>
              Connexions et dernière synchronisation
            </CardDescription>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link href="/mailboxes">Gérer</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {data && data.mailboxes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Aucune boîte configurée. Ajoutez une connexion pour démarrer.
              </p>
            ) : (
              <ul className="flex flex-col">
                {data?.mailboxes.map((mailbox) => {
                  // A send-only box is never collected: "pending" is its normal state.
                  const sendOnly =
                    mailbox.send_only && mailbox.status === "pending";
                  const state = sendOnly
                    ? { label: "Envoi seul", tone: "secondary" as const }
                    : (mailboxStatus[mailbox.status] ?? {
                        label: mailbox.status,
                        tone: "warning" as const,
                      });
                  return (
                    <li
                      key={mailbox.id}
                      className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {mailbox.name}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {sendOnly
                            ? "Sert aux envois, aucun message relevé"
                            : mailbox.last_sync_at
                              ? `Synchronisée le ${new Date(mailbox.last_sync_at).toLocaleString("fr-FR")}`
                              : "Jamais synchronisée"}
                        </p>
                      </div>
                      <Badge variant={state.tone}>{state.label}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}
