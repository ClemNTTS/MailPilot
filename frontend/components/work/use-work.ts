"use client";

import { useQuery } from "@tanstack/react-query";

import { apiJson, apiList } from "@/app/api";
import type { Role } from "@/lib/navigation";
import { canSeeWork, workSummaryKey, type WorkSummary } from "@/lib/work";

export type AssignableUser = { id: string; full_name: string; role: Role };

/** Open decisions and problems of the current user: sidebar badge and tab counts. */
export function useWorkSummary(role: Role | undefined) {
  return useQuery({
    queryKey: workSummaryKey,
    queryFn: () => apiJson<WorkSummary>("/api/v1/work/summary"),
    enabled: canSeeWork(role),
    refetchInterval: 30_000,
    retry: false,
  });
}

/**
 * People work can be handed to, whatever the role of the reader. A decision only goes to
 * someone who may decide (`for=decisions`: reviewers and administrators).
 */
export function useAssignableUsers(purpose?: "decisions") {
  return useQuery({
    queryKey: ["users", "assignable", purpose ?? "all"],
    queryFn: () =>
      apiList<AssignableUser>(
        `/api/v1/users/assignable${purpose ? `?for=${purpose}` : ""}`,
      ),
    retry: false,
  });
}
