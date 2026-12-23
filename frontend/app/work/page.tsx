"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { Suspense, useEffect } from "react";

import { useTranslations } from "use-intl";
import { useCan, useSession } from "@/components/session";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DecisionsPanel } from "@/components/work/decisions-panel";
import { ProblemsPanel } from "@/components/work/problems-panel";
import { useWorkSummary } from "@/components/work/use-work";
import {
  canSeeWork,
  chooseWorkTab,
  parseWorkTab,
  workHref,
  workTabLabel,
  workTabs,
  type WorkTab,
} from "@/lib/work";

export default function WorkPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <WorkWorkspace />
    </Suspense>
  );
}

function WorkWorkspace() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const session = useSession();
  const summary = useWorkSummary();
  const allowed = canSeeWork(useCan());
  const tab = parseWorkTab(searchParams.get("tab"));
  // No tab asked for: wait for the counts, then write the chosen tab in the address once.
  const ready = !session.isPending && !summary.isLoading;
  const chosen = chooseWorkTab(null, summary.data);

  // Written into the history, not asked of the router: a navigation to this very page,
  // started on arrival, would race with a line opened in the meantime.
  useEffect(() => {
    if (tab || !ready || !allowed) return;
    if (window.location.pathname === "/work")
      window.history.replaceState(null, "", workHref(chosen, searchParams));
  }, [tab, ready, allowed, chosen, searchParams]);

  function open(next: string) {
    const target = parseWorkTab(next);
    if (target)
      router.replace(workHref(target, searchParams), { scroll: false });
  }

  const counts: Record<WorkTab, number | undefined> = {
    decisions: summary.data?.decisions?.open,
    problems: summary.data?.problems?.open,
  };

  return (
    <>
      <PageHeader
        title={t("nav.items.work")}
        description={t("workQueue.page.description")}
      />
      {!session.isPending && !allowed ? (
        <Alert>
          <CircleAlert />
          <AlertTitle>{t("workQueue.page.forbiddenTitle")}</AlertTitle>
          <AlertDescription>
            {t("workQueue.page.forbiddenDescription")}
          </AlertDescription>
        </Alert>
      ) : !tab ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-9 w-80 max-w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <Tabs value={tab} onValueChange={open} className="min-w-0 gap-4">
          <TabsList>
            {workTabs.map((key) => (
              <TabsTrigger key={key} value={key}>
                {workTabLabel(t, key)}
                {counts[key] !== undefined && (
                  <Badge variant={counts[key] ? "warning" : "secondary"}>
                    {counts[key]}
                  </Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="decisions">
            <DecisionsPanel initialQuery={searchParams.get("q") ?? ""} />
          </TabsContent>
          <TabsContent value="problems">
            <ProblemsPanel initialQuery={searchParams.get("q") ?? ""} />
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
