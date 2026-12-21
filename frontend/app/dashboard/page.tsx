"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleAlert,
  FileCheck2,
  FileStack,
  Hourglass,
  Inbox,
  Sparkles,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { apiJson } from "../api";
import { useCan } from "@/components/session";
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
import { useWorkSummary } from "@/components/work/use-work";
import { groupCounts, groupHref, groupShares, plural } from "@/lib/case-groups";
import { statusLabel } from "@/lib/case-status";
import { canSeeWork, workTotal } from "@/lib/work";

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
  /** Null for whoever does not manage the settings: the cost of the engine is theirs. */
  ai: { tokens: number } | null;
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
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
  href?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon className="size-4" />
          {label}
        </CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">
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
  const can = useCan();
  const openWork = workTotal(useWorkSummary().data);
  const data = query.data;
  const loading = query.isLoading;
  const total = data?.total ?? 0;
  // The three cards after "Dossiers reçus" split every case: their shares add up to 100 %.
  const byStatus = data?.by_status ?? {};
  const counts = groupCounts(byStatus);
  const shares = groupShares(counts);
  const awaitingSender =
    (byStatus.incomplete ?? 0) + (byStatus.warning_sent ?? 0);
  const inProgress = counts.waiting - awaitingSender;
  const decided = (byStatus.approved ?? 0) + (byStatus.rejected ?? 0);
  const activity = data?.activity ?? [];
  const receivedOverPeriod = activity.reduce(
    (sum, day) => sum + day.received,
    0,
  );
  const statuses = Object.entries(data?.by_status ?? {}).sort(
    (left, right) => right[1] - left[1],
  );
  const largestStatus = statuses[0]?.[1] ?? 0;

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        description="Voyez d’un coup d’œil les dossiers reçus, ce qui attend votre équipe et ce qui est terminé."
        actions={
          <>
            {canSeeWork(can) && (
              <Button asChild>
                <Link href="/work">
                  À traiter
                  {openWork > 0 && (
                    <Badge variant="secondary">{openWork}</Badge>
                  )}
                </Link>
              </Button>
            )}
            {can("cases.view") && (
              <Button asChild variant="outline">
                <Link href="/cases">
                  Voir les dossiers
                  <ArrowRight data-icon="inline-end" />
                </Link>
              </Button>
            )}
          </>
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
          detail="Tous les dossiers, terminés compris"
          icon={FileStack}
          loading={loading}
          href="/cases?scope=all"
        />
        <Kpi
          label="Dossiers à valider"
          value={number.format(counts.to_review)}
          detail={`${shares.to_review} % des dossiers · à valider ou bloqués, votre équipe doit décider`}
          icon={FileCheck2}
          loading={loading}
          href={groupHref("to_review")}
        />
        <Kpi
          label="Dossiers en attente"
          value={number.format(counts.waiting)}
          detail={`${shares.waiting} % des dossiers · ${plural(awaitingSender, "attend", "attendent")} la réponse du correspondant${
            inProgress > 0 ? `, ${inProgress} en cours d’analyse` : ""
          }`}
          icon={Hourglass}
          loading={loading}
          href={groupHref("waiting")}
        />
        <Kpi
          label="Dossiers terminés"
          value={number.format(counts.finished)}
          detail={`${shares.finished} % des dossiers · ${plural(counts.finished - decided, "complet", "complets")}, ${plural(decided, "approuvé ou rejeté", "approuvés ou rejetés")}`}
          icon={Sparkles}
          loading={loading}
          href={groupHref("finished")}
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
              {data?.ai && (
                <Stat
                  label="Volume traité par l’IA"
                  hint="En tokens, l’unité de mesure du moteur d’IA"
                  value={number.format(data.ai.tokens ?? 0)}
                />
              )}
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
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Boîtes e-mail</CardTitle>
            <CardDescription>
              Connexions et dernière synchronisation
            </CardDescription>
            {can("mailboxes.manage") && (
              <CardAction>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/mailboxes">Gérer</Link>
                </Button>
              </CardAction>
            )}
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
