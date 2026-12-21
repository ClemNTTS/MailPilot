"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { Suspense, useEffect } from "react";

import { useSession } from "@/components/app-sidebar";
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
  workTabLabels,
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
  const router = useRouter();
  const searchParams = useSearchParams();
  const session = useSession();
  const role = session.data?.role;
  const summary = useWorkSummary(role);
  const allowed = canSeeWork(role);
  const tab = parseWorkTab(searchParams.get("tab"));
  // No tab asked for: wait for the counts, then write the chosen tab in the address once.
  const ready = !session.isPending && !summary.isLoading;
  const chosen = chooseWorkTab(null, summary.data);

  useEffect(() => {
    if (tab || !ready || !allowed) return;
    router.replace(workHref(chosen, searchParams), { scroll: false });
  }, [tab, ready, allowed, chosen, router, searchParams]);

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
        title="À traiter"
        description="Tout ce qui attend une action de votre part : les décisions à prendre sur un dossier, et les problèmes qui empêchent MailPilot d’avancer."
      />
      {!session.isPending && !allowed ? (
        <Alert>
          <CircleAlert />
          <AlertTitle>Cette page n’est pas ouverte à votre profil</AlertTitle>
          <AlertDescription>
            Votre accès permet de consulter les dossiers, pas de les traiter.
            Demandez à un administrateur si vous devez intervenir.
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
            {(["decisions", "problems"] as const).map((key) => (
              <TabsTrigger key={key} value={key}>
                {workTabLabels[key]}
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
