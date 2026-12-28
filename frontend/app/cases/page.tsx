"use client";

import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Download, Save } from "lucide-react";
import { Suspense, useEffect, useMemo, useState } from "react";

import { useLocale, useTranslations } from "use-intl";
import { api } from "../api";
import { CasesFilters } from "@/components/cases-list/cases-filters";
import {
  ALL,
  defaults,
  filterKeys,
  type Filters,
  filtersFromUrl,
  filtersFromView,
  PAGE_SIZE,
  toQuery,
} from "@/components/cases-list/cases-model";
import { CasesTable } from "@/components/cases-list/cases-table";
import { SaveViewDialog } from "@/components/cases-list/save-view-dialog";
import { PageHeader } from "@/components/page-header";
import { useCan, useSession } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { intlLocale } from "@/lib/i18n";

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

  // Keep the address shareable: the filters are the URL. Written straight into the
  // history, which Next.js follows, and only when it differs: asking the router for it
  // started a navigation to this very list on arrival, and a case opened before that
  // navigation ended kept the list on screen under the case's address.
  useEffect(() => {
    const query = toQuery(filters, false).toString();
    const address = query ? `/cases?${query}` : "/cases";
    const { pathname, search: current } = window.location;
    if (pathname === "/cases" && pathname + current !== address)
      window.history.replaceState(null, "", address);
  }, [filters]);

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
    queryFn: () =>
      api.get("/api/v1/cases", { query: new URLSearchParams(apiQuery) }),
    placeholderData: (previous) => previous,
  });
  const views = useQuery({
    queryKey: ["case-views"],
    queryFn: async () => (await api.get("/api/v1/cases/views")).items,
  });
  const saveView = useMutation({
    mutationFn: () =>
      api.post("/api/v1/cases/views", {
        body: {
          name: viewName,
          filters,
          sort_by: filters.sort_by,
          sort_direction: filters.sort_direction,
          is_shared: can("views.share") && shareView,
        },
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
      api.delete("/api/v1/cases/views/{view_id}", { path: { view_id: id } }),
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
      ...filtersFromView(view.filters),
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

      <CasesFilters
        search={search}
        setSearch={setSearch}
        filters={filters}
        update={update}
        rangeFilters={rangeFilters}
        activeFilters={activeFilters}
        reset={reset}
        views={views}
        selectedView={selectedView}
        applyView={applyView}
        canRemoveView={canRemoveView}
        removeView={removeView}
      />

      {finishedHidden > 0 && (result?.items.length ?? 0) > 0 && (
        <p className="mb-3 text-sm text-muted-foreground">
          {hiddenNotice}{" "}
          <Button variant="link" className="h-auto p-0" onClick={showFinished}>
            {t("cases.list.showThem")}
          </Button>
        </p>
      )}

      <CasesTable
        cases={cases}
        result={result}
        filters={filters}
        sortBy={sortBy}
        receivedFormat={receivedFormat}
        finishedHidden={finishedHidden}
        hiddenNotice={hiddenNotice}
        showFinished={showFinished}
        activeFilters={activeFilters}
        reset={reset}
        page={page}
        setPage={setPage}
        pages={pages}
        total={total}
      />

      <SaveViewDialog
        saveDialog={saveDialog}
        setSaveDialog={setSaveDialog}
        viewName={viewName}
        setViewName={setViewName}
        shareView={shareView}
        setShareView={setShareView}
        can={can}
        saveView={saveView}
      />
    </>
  );
}
