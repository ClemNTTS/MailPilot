"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  Clock,
  Download,
  Save,
  Search,
  SearchX,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useState } from "react";

import { useLocale, useTranslations } from "use-intl";
import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan, useSession } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type CaseGroup, groupFilter, groupLabel } from "@/lib/case-groups";
import { riskLabel } from "@/lib/case-labels";
import { statusKeys, statusLabel, statusTone } from "@/lib/case-status";
import { intlLocale, type T as Translator } from "@/lib/i18n";

type Case = {
  id: string;
  external_reference: string;
  title: string;
  sender_email: string;
  status: string;
  completeness_score: number;
  risk_level: string;
  received_at: string;
  retry_scheduled?: boolean;
};
type Page<T> = {
  items: T[];
  page: number;
  page_size: number;
  total: number;
  /** Finished cases that match the filters and were left out of the work list. */
  finished_hidden?: number;
};
type Filters = {
  q: string;
  status: string;
  risk_level: string;
  completeness_min: string;
  completeness_max: string;
  /** "" lists the cases still in progress; "all" adds the finished ones. */
  scope: string;
  sort_by: string;
  sort_direction: string;
};
type SavedView = {
  id: string;
  name: string;
  filters: Partial<Filters>;
  sort_by: string;
  sort_direction: string;
  is_shared: boolean;
  user_id?: string;
};

const defaults: Filters = {
  q: "",
  status: "",
  risk_level: "",
  completeness_min: "",
  completeness_max: "",
  scope: "",
  sort_by: "updated_at",
  sort_direction: "desc",
};
const filterKeys = [
  "q",
  "status",
  "risk_level",
  "completeness_min",
  "completeness_max",
] as const;
const riskLevels = ["low", "medium", "high"] as const;
/** A risk level as the table shows it; an unknown one keeps its code. */
function riskLevelLabel(t: Translator, risk: string): string {
  return (riskLevels as readonly string[]).includes(risk)
    ? t(`cases.list.riskLevel.${risk as (typeof riskLevels)[number]}`)
    : risk;
}
const riskTone = (risk: string) =>
  risk === "high" ? "destructive" : risk === "medium" ? "warning" : "success";
const ALL = "all";
const groupOrder: CaseGroup[] = ["to_review", "waiting", "finished"];
const PAGE_SIZE = 20;

function filtersFromUrl(params: URLSearchParams): Filters {
  const next = { ...defaults };
  for (const key of Object.keys(defaults) as Array<keyof Filters>) {
    const value = params.get(key);
    if (value) next[key] = value;
  }
  return next;
}

function toQuery(filters: Filters, withDefaults: boolean): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    const isDefault = value === defaults[key as keyof Filters];
    if (value && (withDefaults || !isDefault)) query.set(key, value);
  }
  return query;
}

export default function CasesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <CasesWorkspace />
    </Suspense>
  );
}

function CasesWorkspace() {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const receivedFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [locale],
  );
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState<Filters>(() =>
    filtersFromUrl(searchParams),
  );
  const [search, setSearch] = useState(filters.q);
  const [page, setPage] = useState(1);
  const [viewName, setViewName] = useState("");
  const [saveDialog, setSaveDialog] = useState(false);
  const [selectedView, setSelectedView] = useState("");
  const [shareView, setShareView] = useState(false);
  const can = useCan();
  const userId = useSession().data?.id;

  function update(patch: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
    setSelectedView("");
  }

  // The search box filters as you type, without a request per keystroke.
  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(() => update({ q: search }), 300);
    return () => clearTimeout(timer);
  }, [search, filters.q]);

  // Keep the address shareable: the filters are the URL.
  useEffect(() => {
    const query = toQuery(filters, false).toString();
    router.replace(query ? `/cases?${query}` : "/cases", { scroll: false });
  }, [filters, router]);

  const apiQuery = useMemo(() => {
    const query = toQuery(filters, true);
    // The work list: finished cases stay out unless asked for. A chosen status says
    // exactly what to list, so it is never narrowed.
    query.delete("scope");
    if (!filters.status && filters.scope !== ALL) query.set("scope", "open");
    query.set("page", String(page));
    query.set("page_size", String(PAGE_SIZE));
    return query.toString();
  }, [filters, page]);
  const exportQuery = useMemo(() => {
    const query = new URLSearchParams(apiQuery);
    query.delete("page");
    query.delete("page_size");
    return query.toString();
  }, [apiQuery]);

  const cases = useQuery({
    queryKey: ["cases", apiQuery],
    queryFn: () => apiJson<Page<Case>>(`/api/v1/cases?${apiQuery}`),
    placeholderData: (previous) => previous,
  });
  const views = useQuery({
    queryKey: ["case-views"],
    queryFn: () => apiList<SavedView>("/api/v1/cases/views"),
  });
  const saveView = useMutation({
    mutationFn: () =>
      apiJson("/api/v1/cases/views", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: viewName,
          filters,
          sort_by: filters.sort_by,
          sort_direction: filters.sort_direction,
          is_shared: can("views.share") && shareView,
        }),
      }),
    onSuccess: async () => {
      setSaveDialog(false);
      setViewName("");
      setShareView(false);
      await queryClient.invalidateQueries({ queryKey: ["case-views"] });
    },
  });
  const removeView = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/cases/views/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setSelectedView("");
      await queryClient.invalidateQueries({ queryKey: ["case-views"] });
    },
  });

  function reset() {
    setFilters(defaults);
    setSearch("");
    setPage(1);
    setSelectedView("");
  }
  function applyView(id: string) {
    const view = views.data?.find((item) => item.id === id);
    if (!view) return;
    const next = {
      ...defaults,
      // A view saved before finished cases were hidden listed them: it still does.
      scope: ALL,
      ...view.filters,
      sort_by: view.sort_by,
      sort_direction: view.sort_direction,
    };
    setFilters(next);
    setSearch(next.q);
    setPage(1);
    setSelectedView(id);
  }
  function sortBy(column: string) {
    update(
      filters.sort_by === column
        ? { sort_direction: filters.sort_direction === "asc" ? "desc" : "asc" }
        : { sort_by: column, sort_direction: "asc" },
    );
  }

  const result = cases.data;
  const total = result?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activeFilters = filterKeys.filter((key) => filters[key]).length;
  const rangeFilters = [
    filters.completeness_min,
    filters.completeness_max,
  ].filter(Boolean).length;
  const error = cases.error || saveView.error || removeView.error;
  const openOnly = !filters.status && filters.scope !== ALL;
  const finishedHidden = openOnly ? (result?.finished_hidden ?? 0) : 0;
  const hiddenNotice = t("counts.cases.finishedHidden", {
    count: finishedHidden,
  });
  const showFinished = () => update({ scope: ALL });
  const chosenView = views.data?.find((item) => item.id === selectedView);
  // Someone else's shared view can only be removed by who may share views.
  const canRemoveView =
    !chosenView ||
    can("views.share") ||
    (chosenView.user_id
      ? chosenView.user_id === userId
      : !chosenView.is_shared);

  function SortableHead({
    column,
    children,
  }: {
    column: string;
    children: React.ReactNode;
  }) {
    const active = filters.sort_by === column;
    const Icon = !active
      ? ChevronsUpDown
      : filters.sort_direction === "asc"
        ? ArrowUp
        : ArrowDown;
    return (
      <TableHead
        aria-sort={
          active
            ? filters.sort_direction === "asc"
              ? "ascending"
              : "descending"
            : "none"
        }
      >
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2.5"
          onClick={() => sortBy(column)}
        >
          {children}
          <Icon data-icon="inline-end" />
        </Button>
      </TableHead>
    );
  }

  return (
    <>
      <PageHeader
        title={t("nav.items.cases")}
        description={t(
          activeFilters > 0
            ? openOnly
              ? "counts.cases.openMatching"
              : "counts.cases.matching"
            : openOnly
              ? "counts.cases.open"
              : "counts.cases.total",
          { count: total },
        )}
        actions={
          <>
            <Button variant="outline" onClick={() => setSaveDialog(true)}>
              <Save data-icon="inline-start" />
              {t("cases.list.saveView")}
            </Button>
            {can("cases.export") && (
              <Button
                onClick={() =>
                  window.location.assign(
                    // Same cases as the list: page and page size do not apply to a file.
                    `/api/v1/integrations/export?format=csv&${exportQuery}`,
                  )
                }
              >
                <Download data-icon="inline-start" />
                {t("cases.list.exportCsv")}
              </Button>
            )}
          </>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <CircleAlert />
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-80">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={t("cases.list.search")}
            placeholder={t("cases.list.searchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>

        <Select
          value={filters.status || ALL}
          onValueChange={(value) =>
            update({ status: value === ALL ? "" : value })
          }
        >
          <SelectTrigger aria-label={t("common.status")} className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL}>{t("cases.list.allStatuses")}</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>{t("cases.list.bySituation")}</SelectLabel>
              {groupOrder.map((group) => (
                <SelectItem key={group} value={groupFilter(group)}>
                  {groupLabel(t, group)}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>{t("cases.list.byStatus")}</SelectLabel>
              {statusKeys.map((value) => (
                <SelectItem key={value} value={value}>
                  {statusLabel(t, value)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          value={filters.risk_level || ALL}
          onValueChange={(value) =>
            update({ risk_level: value === ALL ? "" : value })
          }
        >
          <SelectTrigger aria-label={t("cases.list.risk")} className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL}>{t("cases.list.allRisks")}</SelectItem>
              {riskLevels.map((value) => (
                <SelectItem key={value} value={value}>
                  {riskLabel(t, value).label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">
              <SlidersHorizontal data-icon="inline-start" />
              {t("cases.completeness")}
              {rangeFilters > 0 && (
                <Badge variant="secondary">{rangeFilters}</Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="completeness-min">
                  {t("cases.list.completenessMin")}
                </FieldLabel>
                <Input
                  id="completeness-min"
                  type="number"
                  min="0"
                  max="100"
                  value={filters.completeness_min}
                  onChange={(event) =>
                    update({ completeness_min: event.target.value })
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="completeness-max">
                  {t("cases.list.completenessMax")}
                </FieldLabel>
                <Input
                  id="completeness-max"
                  type="number"
                  min="0"
                  max="100"
                  value={filters.completeness_max}
                  onChange={(event) =>
                    update({ completeness_max: event.target.value })
                  }
                />
              </Field>
            </FieldGroup>
          </PopoverContent>
        </Popover>

        {!filters.status && (
          <div className="flex h-9 items-center gap-2 px-1">
            <Switch
              id="show-finished"
              checked={filters.scope === ALL}
              onCheckedChange={(checked) =>
                update({ scope: checked ? ALL : "" })
              }
            />
            <Label htmlFor="show-finished" className="font-normal">
              {t("cases.list.showFinished")}
            </Label>
          </div>
        )}

        {activeFilters > 0 && (
          <Button variant="ghost" onClick={reset}>
            <X data-icon="inline-start" />
            {t("cases.list.clearAll")}
          </Button>
        )}

        {views.data && views.data.length > 0 && (
          <div className="flex items-center gap-1 sm:ml-auto">
            <Select value={selectedView} onValueChange={applyView}>
              <SelectTrigger
                aria-label={t("cases.list.savedView")}
                className="w-52"
              >
                <SelectValue placeholder={t("cases.list.savedViews")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {views.data.map((view) => (
                    <SelectItem key={view.id} value={view.id}>
                      {view.is_shared
                        ? t("cases.list.sharedView", { name: view.name })
                        : view.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {canRemoveView && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("cases.list.removeView")}
                disabled={!selectedView || removeView.isPending}
                onClick={() => selectedView && removeView.mutate(selectedView)}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        )}
      </div>

      {finishedHidden > 0 && (result?.items.length ?? 0) > 0 && (
        <p className="mb-3 text-sm text-muted-foreground">
          {hiddenNotice}{" "}
          <Button variant="link" className="h-auto p-0" onClick={showFinished}>
            {t("cases.list.showThem")}
          </Button>
        </p>
      )}

      <Card className="gap-0 overflow-hidden py-0">
        {cases.isPending ? (
          <div className="flex flex-col gap-2 p-4">
            {[0, 1, 2, 3, 4].map((item) => (
              <Skeleton key={item} className="h-10" />
            ))}
          </div>
        ) : result?.items.length ? (
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <SortableHead column="external_reference">
                  {t("cases.list.columns.reference")}
                </SortableHead>
                <TableHead>{t("cases.list.columns.case")}</TableHead>
                <SortableHead column="status">
                  {t("common.status")}
                </SortableHead>
                <SortableHead column="completeness_score">
                  {t("cases.completeness")}
                </SortableHead>
                <SortableHead column="risk_level">
                  {t("cases.list.risk")}
                </SortableHead>
                <SortableHead column="received_at">
                  {t("cases.list.columns.received")}
                </SortableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Link
                      className="font-mono text-[13px] font-medium text-primary hover:underline"
                      href={`/cases/${item.id}`}
                    >
                      {item.external_reference}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-sm">
                    <p className="truncate font-medium">{item.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {item.sender_email}
                    </p>
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusTone(item.status)}>
                      {statusLabel(t, item.status)}
                    </Badge>
                    {item.retry_scheduled && (
                      <p
                        className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"
                        title={t("cases.list.retryHint")}
                      >
                        <Clock className="size-3" />
                        {t("labels.runStatus.waiting")}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex w-32 items-center gap-2">
                      <Progress
                        value={Math.max(
                          0,
                          Math.min(item.completeness_score, 100),
                        )}
                        aria-label={t("cases.completeness")}
                      />
                      <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">
                        {t("cases.percent", {
                          value: Math.round(item.completeness_score),
                        })}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={riskTone(item.risk_level)}>
                      {riskLevelLabel(t, item.risk_level)}
                    </Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {item.received_at
                      ? receivedFormat.format(new Date(item.received_at))
                      : "—"}
                  </TableCell>
                  <TableCell>
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/cases/${item.id}`}>{t("common.open")}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {finishedHidden > 0 ? <CircleCheck /> : <SearchX />}
              </EmptyMedia>
              <EmptyTitle>
                {finishedHidden > 0
                  ? t("cases.list.empty.noneOpen")
                  : t("cases.list.empty.noneFound")}
              </EmptyTitle>
              <EmptyDescription>
                {finishedHidden > 0
                  ? hiddenNotice
                  : t("cases.list.empty.changeFilters")}
              </EmptyDescription>
            </EmptyHeader>
            {(finishedHidden > 0 || activeFilters > 0) && (
              <EmptyContent>
                {finishedHidden > 0 && (
                  <Button onClick={showFinished}>
                    {t("cases.list.showFinished")}
                  </Button>
                )}
                {activeFilters > 0 && (
                  <Button variant="outline" onClick={reset}>
                    {t("cases.list.empty.resetFilters")}
                  </Button>
                )}
              </EmptyContent>
            )}
          </Empty>
        )}
        <div className="flex items-center justify-between gap-4 border-t px-4 py-3">
          <p className="text-sm text-muted-foreground">
            {t("cases.list.pagination", {
              page: result?.page || page,
              pages,
              total,
            })}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
            >
              {t("common.previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage((current) => current + 1)}
            >
              {t("common.next")}
            </Button>
          </div>
        </div>
      </Card>

      <Dialog open={saveDialog} onOpenChange={setSaveDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("cases.list.saveDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("cases.list.saveDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="view-name">
              {t("cases.list.saveDialog.name")}
            </FieldLabel>
            <Input
              id="view-name"
              autoFocus
              value={viewName}
              onChange={(event) => setViewName(event.target.value)}
              placeholder={t("cases.list.saveDialog.namePlaceholder")}
            />
          </Field>
          {can("views.share") && (
            <Field orientation="horizontal" className="rounded-xl border p-4">
              <FieldContent>
                <FieldLabel htmlFor="view-shared">
                  {t("cases.list.saveDialog.share")}
                </FieldLabel>
                <FieldDescription>
                  {t("cases.list.saveDialog.shareDescription")}
                </FieldDescription>
              </FieldContent>
              <Switch
                id="view-shared"
                checked={shareView}
                onCheckedChange={setShareView}
              />
            </Field>
          )}
          <DialogFooter>
            <Button
              disabled={viewName.trim().length < 2 || saveView.isPending}
              onClick={() => saveView.mutate()}
            >
              <Save data-icon="inline-start" />
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
