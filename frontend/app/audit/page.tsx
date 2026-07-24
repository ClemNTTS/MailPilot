"use client";

import { useQuery } from "@tanstack/react-query";
import { History, ShieldCheck } from "lucide-react";

import { apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

type AuditEvent = {
  id: string;
  created_at: string;
  event_type: string;
  entity_type?: string;
  message: string;
};

export default function AuditPage() {
  const events = useQuery({
    queryKey: ["audit"],
    queryFn: () => apiList<AuditEvent>("/api/v1/audit"),
    refetchInterval: 30_000,
  });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Traçabilité"
        title="Journal d’audit"
        description="Historique horodaté des actions sensibles, décisions humaines et traitements automatiques."
        actions={
          <Badge variant="success">
            <ShieldCheck />
            Journal actif
          </Badge>
        }
      />
      {events.error && (
        <Alert variant="destructive">
          <AlertDescription>{events.error.message}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Événements récents</CardTitle>
          <CardDescription>
            {events.data?.length ?? 0} événement(s) affiché(s).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {events.isPending ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((item) => (
                <Skeleton key={item} className="h-16 rounded-xl" />
              ))}
            </div>
          ) : events.data?.length ? (
            <div className="relative before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-border">
              {events.data.map((item) => (
                <div key={item.id} className="relative flex gap-4 pb-5">
                  <div className="z-10 flex size-10 shrink-0 items-center justify-center rounded-full border bg-background text-primary">
                    <History />
                  </div>
                  <div className="min-w-0 flex-1 rounded-xl border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="outline">{item.event_type}</Badge>
                      <time className="text-xs text-muted-foreground">
                        {new Date(item.created_at).toLocaleString("fr-FR")}
                      </time>
                    </div>
                    <p className="mt-2 text-sm">{item.message}</p>
                    {item.entity_type && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Ressource : {item.entity_type}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Aucun événement d’audit.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
