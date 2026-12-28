"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Filter,
  History,
  Link2,
  MessageSquareText,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  UserCheck,
  UserMinus,
  UserRound,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useLocale, useTranslations } from "use-intl";
import { api } from "@/app/api";
import { useCan, useSession } from "@/components/session";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  isWorkPriority,
  workPriorities,
  workPriorityChoice,
  workPriorityName,
} from "@/components/work/priority";
import { useAssignableUsers } from "@/components/work/use-work";
import { riskLabel } from "@/lib/case-labels";
import { intlLocale, type T } from "@/lib/i18n";
import type { components } from "@/lib/api-schema";
import { cn } from "@/lib/utils";
import {
  canHandleIncidents,
  problemEventLabel,
  problemRepairLink,
  readableEvidence,
  workSummaryKey,
} from "@/lib/work";

type Problem = components["schemas"]["OperationalExceptionOut"];
/** What can be done to one problem: each with the body its route takes. */
type ProblemChange = { id: string } & (
  | { action: "lock" | "unlock" }
  | { action: "assign"; body: components["schemas"]["ExceptionAssignIn"] }
  | { action: "priority"; body: components["schemas"]["ExceptionPriorityIn"] }
  | { action: "resolve"; body: components["schemas"]["ExceptionResolutionIn"] }
);
type SavedView = components["schemas"]["ExceptionSavedViewOut"];
/** A filter of a saved view: the server keeps them as they were sent, unread. */
const savedFilter = (view: SavedView, name: string): string => {
  const value = view.filters?.[name];
  return typeof value === "string" ? value : "";
};

// Problem types of the server, in the order of the filter; their text is in
// `workQueue.problems.types`.
const problemTypes = [
  "low_confidence",
  "missing_document",
  "unreadable_document",
  "source_inconsistency",
  "iban_changed",
  "holder_mismatch",
  "potential_duplicate",
  "prompt_injection",
  "pipeline_error",
  "sync_error",
  "credential_expiring",
  "automatic_reply_blocked",
  "sla_breach",
] as const;
type ProblemType = (typeof problemTypes)[number];
/** The least pressing first, as the menus of this panel list them. */
const priorityChoices = [...workPriorities].reverse();
const priorityVariants: Record<
  string,
  "secondary" | "outline" | "warning" | "destructive"
> = {
  low: "secondary",
  normal: "outline",
  high: "warning",
  urgent: "destructive",
};

function typeLabel(t: T, type: string): string {
  return (problemTypes as readonly string[]).includes(type)
    ? t(`workQueue.problems.types.${type as ProblemType}`)
    : t("workQueue.problems.otherType");
}

/** Every problem still to settle: the server's own filter. */
const TODO = "todo";

export function ProblemsPanel({
  initialQuery = "",
}: {
  initialQuery?: string;
}) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const queryClient = useQueryClient();
  const can = useCan();
  const userId = useSession().data?.id;
  // Without this right the list is read-only: nothing below may change a problem.
  const handle = canHandleIncidents(can);
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState(TODO);
  const [type, setType] = useState("");
  const [priority, setPriority] = useState("");
  const [risk, setRisk] = useState("");
  const [assignee, setAssignee] = useState("");
  const [sortBy, setSortBy] = useState("priority");
  const [selected, setSelected] = useState<Problem>();
  const [checked, setChecked] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [comment, setComment] = useState("");
  const [resolution, setResolution] = useState("");
  const [viewName, setViewName] = useState("");
  const params = new URLSearchParams({
    q: query,
    status,
    exception_type: type,
    priority,
    risk_level: risk,
    assigned_to: assignee,
    sort_by: sortBy,
    page_size: "100",
  });
  const problems = useQuery({
    queryKey: ["exceptions", params.toString()],
    queryFn: async () =>
      (await api.get("/api/v1/exceptions", { query: params })).items,
    refetchInterval: 30_000,
  });
  const users = useAssignableUsers();
  const views = useQuery({
    queryKey: ["exception-views"],
    queryFn: () => api.get("/api/v1/exceptions/views"),
  });
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["exceptions"] }),
      queryClient.invalidateQueries({ queryKey: workSummaryKey }),
    ]);
  const refresh = useMutation({
    mutationFn: () => api.post("/api/v1/exceptions/refresh"),
    onSuccess: invalidate,
  });
  const mutateItem = useMutation({
    mutationFn: (change: ProblemChange) => {
      const path = { exception_id: change.id };
      switch (change.action) {
        case "lock":
          return api.post("/api/v1/exceptions/{exception_id}/lock", { path });
        case "unlock":
          return api.post("/api/v1/exceptions/{exception_id}/unlock", {
            path,
          });
        case "assign":
          return api.patch("/api/v1/exceptions/{exception_id}/assign", {
            path,
            body: change.body,
          });
        case "priority":
          return api.patch("/api/v1/exceptions/{exception_id}/priority", {
            path,
            body: change.body,
          });
        case "resolve":
          return api.post("/api/v1/exceptions/{exception_id}/resolve", {
            path,
            body: change.body,
          });
      }
    },
    onSuccess: async (item, variables) => {
      setSelected(item);
      if (variables.action === "resolve") setResolution("");
      await invalidate();
    },
  });
  const addComment = useMutation({
    mutationFn: (id: string) =>
      api.post("/api/v1/exceptions/{exception_id}/comments", {
        path: { exception_id: id },
        body: { comment },
      }),
    onSuccess: async () => {
      setComment("");
      if (selected) {
        setSelected(
          await api.get("/api/v1/exceptions/{exception_id}", {
            path: { exception_id: selected.id },
          }),
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });
  const bulk = useMutation({
    mutationFn: (body: components["schemas"]["ExceptionBulkIn"]) =>
      api.post("/api/v1/exceptions/bulk", { body }),
    onSuccess: async () => {
      setChecked([]);
      setBulkAssignee("");
      await invalidate();
    },
  });
  const saveView = useMutation({
    mutationFn: () =>
      api.post("/api/v1/exceptions/views", {
        body: {
          name: viewName,
          filters: {
            q: query,
            status,
            exception_type: type,
            priority,
            risk_level: risk,
          },
          sort_by: sortBy,
          sort_direction: "desc",
          is_shared: false,
        },
      }),
    onSuccess: async () => {
      setViewName("");
      await queryClient.invalidateQueries({ queryKey: ["exception-views"] });
    },
  });

  const stats = useMemo(() => {
    const items = problems.data || [];
    return {
      total: items.length,
      urgent: items.filter((item) => item.priority === "urgent").length,
      unassigned: items.filter((item) => !item.assigned_to).length,
      late: items.filter((item) => item.exception_type === "sla_breach").length,
    };
  }, [problems.data]);
  const statCards = [
    {
      label: t("workQueue.problems.stats.total"),
      value: stats.total,
      icon: ShieldAlert,
    },
    {
      label: t("workQueue.problems.stats.urgent"),
      value: stats.urgent,
      icon: AlertTriangle,
    },
    {
      label: t("workQueue.problems.stats.unassigned"),
      value: stats.unassigned,
      icon: UserRound,
    },
    {
      label: t("workQueue.problems.stats.late"),
      value: stats.late,
      icon: Clock3,
    },
  ];
  const filtered = Boolean(
    query || type || priority || risk || assignee || status !== TODO,
  );
  const actionError = refresh.error || bulk.error || saveView.error;
  const dialogError = mutateItem.error || addComment.error;
  const evidence = readableEvidence(t, selected?.evidence_lines);
  const repairLink = selected
    ? problemRepairLink(t, selected.exception_type, can)
    : null;
  // Someone else took it: only who may take over can give it back or close it.
  const heldByOther = Boolean(
    selected?.locked_by &&
    selected.locked_by !== userId &&
    !can("incidents.override"),
  );

  function applyView(view: SavedView) {
    setQuery(savedFilter(view, "q"));
    // Filters saved before « À régler » had its own value used "open".
    const saved = savedFilter(view, "status");
    setStatus(saved === "open" ? TODO : saved);
    setType(savedFilter(view, "exception_type"));
    setPriority(savedFilter(view, "priority"));
    setRisk(savedFilter(view, "risk_level"));
    setSortBy(view.sort_by || "priority");
  }

  function toggle(id: string) {
    setChecked((items) =>
      items.includes(id) ? items.filter((item) => item !== id) : [...items, id],
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
          {t("workQueue.problems.intro")}
        </p>
        {handle && (
          <Button
            variant="outline"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw
              data-icon="inline-start"
              className={cn(refresh.isPending && "animate-spin")}
            />
            {t("workQueue.problems.scan")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {statCards.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="min-w-0">
            <CardContent className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
              </div>
              <Icon className="size-6 shrink-0 text-primary max-sm:hidden" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
            <div className="relative min-w-0 xl:col-span-2">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t("workQueue.problems.filters.searchLabel")}
                className="pl-9"
                placeholder={t("workQueue.problems.filters.searchPlaceholder")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <NativeSelect
              aria-label={t("workQueue.problems.filters.progressLabel")}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value={TODO}>
                {t("workQueue.problems.filters.todo")}
              </option>
              <option value="resolved">
                {t("workQueue.problems.filters.resolved")}
              </option>
              <option value="">{t("workQueue.problems.filters.all")}</option>
            </NativeSelect>
            <NativeSelect
              aria-label={t("workQueue.problems.filters.typeLabel")}
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              <option value="">
                {t("workQueue.problems.filters.allTypes")}
              </option>
              {problemTypes.map((value) => (
                <option key={value} value={value}>
                  {typeLabel(t, value)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label={t("workQueue.priorityLabel")}
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            >
              <option value="">
                {t("workQueue.problems.filters.allPriorities")}
              </option>
              {priorityChoices.map((value) => (
                <option key={value} value={value}>
                  {workPriorityName(t, value)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label={t("workQueue.problems.filters.riskLabel")}
              value={risk}
              onChange={(event) => setRisk(event.target.value)}
            >
              <option value="">
                {t("workQueue.problems.filters.allRisks")}
              </option>
              <option value="low">
                {t("workQueue.problems.filters.riskLow")}
              </option>
              <option value="medium">
                {t("workQueue.problems.filters.riskMedium")}
              </option>
              <option value="high">
                {t("workQueue.problems.filters.riskHigh")}
              </option>
            </NativeSelect>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="size-4 text-muted-foreground max-sm:hidden" />
            <div className="min-w-0 max-sm:w-full sm:w-56">
              <NativeSelect
                aria-label={t("workQueue.problems.filters.assigneeLabel")}
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
              >
                <option value="">
                  {t("workQueue.problems.filters.everyone")}
                </option>
                <option value="unassigned">
                  {t("workQueue.problems.stats.unassigned")}
                </option>
                {users.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.full_name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="min-w-0 max-sm:w-full sm:w-48">
              <NativeSelect
                aria-label={t("workQueue.problems.filters.sortLabel")}
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
              >
                <option value="priority">
                  {t("workQueue.problems.filters.sortPriority")}
                </option>
                <option value="created_at">
                  {t("workQueue.problems.filters.sortDate")}
                </option>
                <option value="sla_due_at">
                  {t("workQueue.problems.filters.sortDueDate")}
                </option>
              </NativeSelect>
            </div>
            {views.data?.map((view) => (
              <Button
                key={view.id}
                size="sm"
                variant="ghost"
                onClick={() => applyView(view)}
              >
                {view.name}
              </Button>
            ))}
            {handle && (
              <div className="flex max-w-full min-w-0 gap-2 max-sm:w-full sm:ml-auto">
                <Input
                  aria-label={t("workQueue.problems.filters.viewNameLabel")}
                  className="min-w-0 sm:w-48"
                  placeholder={t(
                    "workQueue.problems.filters.viewNamePlaceholder",
                  )}
                  value={viewName}
                  onChange={(event) => setViewName(event.target.value)}
                />
                <Button
                  aria-label={t("workQueue.problems.filters.saveView")}
                  title={t("workQueue.problems.filters.saveView")}
                  disabled={viewName.trim().length < 2 || saveView.isPending}
                  size="icon"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => saveView.mutate()}
                >
                  <Save />
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {handle && checked.length > 0 && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>
            {t("workQueue.problems.selection.count", { count: checked.length })}
          </AlertTitle>
          <AlertDescription className="min-w-0">
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <div className="min-w-0 max-sm:w-full sm:w-64">
                <NativeSelect
                  aria-label={t("workQueue.problems.selection.assigneeLabel")}
                  value={bulkAssignee}
                  onChange={(event) => setBulkAssignee(event.target.value)}
                >
                  <option value="">
                    {t("workQueue.problems.selection.choosePerson")}
                  </option>
                  {users.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.full_name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!bulkAssignee || bulk.isPending}
                onClick={() =>
                  bulk.mutate({
                    ids: checked,
                    action: "assign",
                    assigned_to: bulkAssignee,
                  })
                }
              >
                <UserCheck data-icon="inline-start" />
                {t("workQueue.problems.selection.assign")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={bulk.isPending}
                onClick={() =>
                  bulk.mutate({
                    ids: checked,
                    action: "priority",
                    priority: "high",
                  })
                }
              >
                {t("workQueue.problems.selection.raisePriority")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
                {t("workQueue.problems.selection.clear")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {(problems.error || actionError) && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>
            {problems.error
              ? t("workQueue.problems.loadFailed")
              : t("workQueue.problems.actionFailed")}
          </AlertTitle>
          <AlertDescription>
            {(problems.error || actionError)?.message}
          </AlertDescription>
        </Alert>
      )}
      {problems.isPending ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : problems.data?.length ? (
        <div className="flex flex-col gap-3">
          {problems.data.map((item) => (
            <Card key={item.id} className="min-w-0">
              <CardContent
                className={cn(
                  "grid items-start gap-4 lg:items-center",
                  handle
                    ? "grid-cols-[auto_minmax(0,1fr)] lg:grid-cols-[auto_minmax(0,1fr)_auto]"
                    : "grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_auto]",
                )}
              >
                {handle && (
                  <Checkbox
                    aria-label={t("workQueue.problems.select", {
                      cause: item.cause,
                    })}
                    className="mt-1 lg:mt-0"
                    checked={checked.includes(item.id)}
                    onCheckedChange={() => toggle(item.id)}
                  />
                )}
                <button
                  type="button"
                  className="min-w-0 text-left"
                  onClick={() => setSelected(item)}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant={priorityVariants[item.priority]}>
                      {workPriorityName(t, item.priority)}
                    </Badge>
                    <Badge variant="outline">
                      {typeLabel(t, item.exception_type)}
                    </Badge>
                    {item.locked_by && (
                      <Badge variant="secondary">
                        <UserCheck />
                        {t("workQueue.problems.beingHandled")}
                      </Badge>
                    )}
                  </span>
                  <span className="mt-3 block font-semibold break-words">
                    {item.cause}
                  </span>
                  <span className="mt-1 block truncate text-sm text-muted-foreground">
                    {item.case_reference
                      ? `${item.case_reference} · ${item.case_title}`
                      : t("workQueue.problems.noCase")}
                  </span>
                </button>
                <Button
                  variant="outline"
                  className={cn(handle && "max-lg:col-span-2")}
                  onClick={() => setSelected(item)}
                >
                  {t("workQueue.problems.examine")}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        !problems.error && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CheckCircle2 />
              </EmptyMedia>
              <EmptyTitle>
                {filtered
                  ? t("workQueue.problems.empty.filteredTitle")
                  : t("workQueue.problems.empty.title")}
              </EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? t("workQueue.problems.empty.filteredDescription")
                  : handle
                    ? t("workQueue.problems.empty.descriptionScan")
                    : t("workQueue.problems.empty.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      )}

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(undefined)}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
          {selected && (
            <>
              <DialogHeader className="min-w-0 pr-8">
                <div className="flex flex-wrap gap-2">
                  <Badge variant={priorityVariants[selected.priority]}>
                    {workPriorityName(t, selected.priority)}
                  </Badge>
                  <Badge variant="outline">
                    {typeLabel(t, selected.exception_type)}
                  </Badge>
                </div>
                <DialogTitle className="break-words">
                  {selected.cause}
                </DialogTitle>
                <DialogDescription className="break-words">
                  {selected.case_reference
                    ? `${selected.case_reference} · ${selected.case_title ?? ""}`
                    : t("workQueue.problems.noCase")}
                </DialogDescription>
              </DialogHeader>
              {dialogError && (
                <Alert variant="destructive" className="min-w-0">
                  <AlertTriangle />
                  <AlertDescription>{dialogError.message}</AlertDescription>
                </Alert>
              )}
              <div className="flex min-w-0 flex-wrap gap-2">
                {selected.case_id && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/cases/${selected.case_id}`}>
                      <Link2 data-icon="inline-start" />
                      {t("workQueue.problems.detail.openCase")}
                    </Link>
                  </Button>
                )}
                {repairLink && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={repairLink.href}>
                      <Wrench data-icon="inline-start" />
                      {repairLink.label}
                    </Link>
                  </Button>
                )}
                {handle && !heldByOther && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={mutateItem.isPending}
                    onClick={() =>
                      mutateItem.mutate({
                        id: selected.id,
                        action: selected.locked_by ? "unlock" : "lock",
                      })
                    }
                  >
                    {selected.locked_by ? (
                      <UserMinus data-icon="inline-start" />
                    ) : (
                      <UserCheck data-icon="inline-start" />
                    )}
                    {selected.locked_by
                      ? t("workQueue.release")
                      : t("workQueue.take")}
                  </Button>
                )}
              </div>
              {handle && (
                <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                  <NativeSelect
                    aria-label={t("workQueue.problems.detail.assignLabel")}
                    value={selected.assigned_to || ""}
                    onChange={(event) =>
                      mutateItem.mutate({
                        id: selected.id,
                        action: "assign",
                        body: { user_id: event.target.value || null },
                      })
                    }
                  >
                    <option value="">{t("workQueue.unassigned")}</option>
                    {users.data?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.full_name}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    aria-label={t("workQueue.problems.detail.changePriority")}
                    value={selected.priority}
                    onChange={(event) => {
                      const priority = event.target.value;
                      if (isWorkPriority(priority))
                        mutateItem.mutate({
                          id: selected.id,
                          action: "priority",
                          body: { priority },
                        });
                    }}
                  >
                    {priorityChoices.map((value) => (
                      <option key={value} value={value}>
                        {workPriorityChoice(t, value)}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
              <Tabs defaultValue="analysis" className="min-w-0">
                <TabsList>
                  <TabsTrigger value="analysis">
                    {t("workQueue.problems.detail.tabs.analysis")}
                  </TabsTrigger>
                  <TabsTrigger value="evidence">
                    {t("workQueue.problems.detail.tabs.evidence")}
                  </TabsTrigger>
                  <TabsTrigger value="comments">
                    {t("workQueue.problems.detail.tabs.comments")}
                  </TabsTrigger>
                  <TabsTrigger value="history">
                    {t("workQueue.problems.detail.tabs.history")}
                  </TabsTrigger>
                  {(handle || selected.status === "resolved") && (
                    <TabsTrigger value="resolve">
                      {t("workQueue.problems.detail.tabs.resolve")}
                    </TabsTrigger>
                  )}
                </TabsList>
                <TabsContent
                  value="analysis"
                  className="grid gap-4 md:grid-cols-2"
                >
                  <Card className="min-w-0">
                    <CardHeader>
                      <CardTitle>
                        {t("workQueue.problems.detail.whatHappens")}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col items-start gap-3">
                      <p className="text-sm break-words">{selected.cause}</p>
                      <Badge variant="secondary">
                        {riskLabel(t, selected.risk_level).label}
                      </Badge>
                    </CardContent>
                  </Card>
                  <Card className="min-w-0">
                    <CardHeader>
                      <CardTitle>
                        {t("workQueue.problems.detail.whatToDo")}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {selected.recommended_actions.length ? (
                        <ol className="flex flex-col gap-2 text-sm">
                          {selected.recommended_actions.map((action, index) => (
                            <li key={action} className="flex min-w-0 gap-2">
                              <span className="font-bold text-primary">
                                {index + 1}.
                              </span>
                              <span className="min-w-0 break-words">
                                {action}
                              </span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          {t("workQueue.problems.detail.noAdvice")}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
                <TabsContent value="evidence">
                  {evidence.length ? (
                    <dl className="flex flex-col rounded-xl border px-3">
                      {evidence.map((line, index) => (
                        <div
                          key={`${line.label}-${index}`}
                          className="grid gap-1 border-b py-2.5 last:border-b-0 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-4"
                        >
                          <dt className="min-w-0 text-sm break-words text-muted-foreground">
                            {line.label}
                          </dt>
                          <dd className="min-w-0 text-sm font-medium break-words">
                            {line.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {t("workQueue.problems.detail.noEvidence")}
                    </p>
                  )}
                </TabsContent>
                <TabsContent value="comments" className="flex flex-col gap-4">
                  {(selected.comments ?? []).map((item) => (
                    <div
                      key={item.id}
                      className="min-w-0 rounded-xl border p-3"
                    >
                      <p className="text-sm break-words">{item.comment}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {new Date(item.created_at).toLocaleString(locale)}
                      </p>
                    </div>
                  ))}
                  {!selected.comments?.length && (
                    <p className="text-sm text-muted-foreground">
                      {t("workQueue.problems.detail.noComments")}
                    </p>
                  )}
                  {handle && (
                    <div className="flex min-w-0 gap-2">
                      <Input
                        aria-label={t("workQueue.problems.detail.commentLabel")}
                        className="min-w-0"
                        placeholder={t(
                          "workQueue.problems.detail.commentPlaceholder",
                        )}
                        value={comment}
                        onChange={(event) => setComment(event.target.value)}
                      />
                      <Button
                        aria-label={t(
                          "workQueue.problems.detail.publishComment",
                        )}
                        title={t("workQueue.problems.detail.publishComment")}
                        disabled={
                          comment.trim().length < 2 || addComment.isPending
                        }
                        size="icon"
                        className="shrink-0"
                        onClick={() => addComment.mutate(selected.id)}
                      >
                        <MessageSquareText />
                      </Button>
                    </div>
                  )}
                </TabsContent>
                <TabsContent value="history" className="flex flex-col gap-3">
                  {(selected.history ?? []).map((event) => (
                    <div
                      key={event.id}
                      className="flex min-w-0 gap-3 rounded-xl border p-3"
                    >
                      <History className="mt-0.5 size-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium break-words">
                          {problemEventLabel(
                            t,
                            event.event_type,
                            event.message,
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(event.created_at).toLocaleString(locale)}
                        </p>
                      </div>
                    </div>
                  ))}
                  {!selected.history?.length && (
                    <p className="text-sm text-muted-foreground">
                      {t("workQueue.problems.detail.noHistory")}
                    </p>
                  )}
                </TabsContent>
                <TabsContent value="resolve" className="flex flex-col gap-3">
                  {selected.status === "resolved" ? (
                    <Alert>
                      <CheckCircle2 />
                      <AlertTitle>
                        {t("workQueue.problems.detail.resolvedTitle")}
                      </AlertTitle>
                      <AlertDescription className="break-words">
                        {selected.resolution ||
                          t("workQueue.problems.detail.noResolution")}
                      </AlertDescription>
                    </Alert>
                  ) : !handle ? null : heldByOther ? (
                    <p className="text-sm text-muted-foreground">
                      {t("workQueue.problems.detail.heldByOther")}
                    </p>
                  ) : (
                    <>
                      <Field>
                        <FieldLabel htmlFor="problem-resolution">
                          {t("workQueue.problems.detail.resolutionLabel")}
                        </FieldLabel>
                        <Textarea
                          id="problem-resolution"
                          className="min-h-28"
                          placeholder={t(
                            "workQueue.problems.detail.resolutionPlaceholder",
                          )}
                          value={resolution}
                          onChange={(event) =>
                            setResolution(event.target.value)
                          }
                        />
                        <FieldDescription>
                          {t("workQueue.problems.detail.resolutionHint")}
                        </FieldDescription>
                      </Field>
                      <Button
                        className="self-start"
                        disabled={
                          resolution.trim().length < 2 || mutateItem.isPending
                        }
                        onClick={() =>
                          mutateItem.mutate({
                            id: selected.id,
                            action: "resolve",
                            body: { resolution, recalculate: true },
                          })
                        }
                      >
                        <CheckCircle2 data-icon="inline-start" />
                        {t("workQueue.problems.detail.markResolved")}
                      </Button>
                    </>
                  )}
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
