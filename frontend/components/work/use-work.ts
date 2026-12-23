"use client";

import { useQuery } from "@tanstack/react-query";

import { api } from "@/app/api";
import { useCan } from "@/components/session";
import type { components } from "@/lib/api-schema";
import { canSeeWork, workSummaryKey } from "@/lib/work";

export type AssignableUser = components["schemas"]["AssignableUser"];

/** Open decisions and problems of the current user: sidebar badge and tab counts. */
export function useWorkSummary() {
  const can = useCan();
  return useQuery({
    queryKey: workSummaryKey,
    queryFn: () => api.get("/api/v1/work/summary"),
    enabled: canSeeWork(can),
    refetchInterval: 30_000,
    retry: false,
  });
}

/**
 * People work can be handed to. A decision only goes to someone who may decide
 * (`for=decisions`). The list is open to whoever sees « À traiter ».
 */
export function useAssignableUsers(purpose?: "decisions", enabled = true) {
  const can = useCan();
  return useQuery({
    queryKey: ["users", "assignable", purpose ?? "all"],
    queryFn: async () =>
      (await api.get("/api/v1/users/assignable", { query: { for: purpose } }))
        .items,
    enabled: enabled && canSeeWork(can),
    retry: false,
  });
}
