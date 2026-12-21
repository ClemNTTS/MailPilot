"use client";

import { useQuery } from "@tanstack/react-query";

import { apiJson, apiList } from "@/app/api";
import { useCan } from "@/components/session";
import { canSeeWork, workSummaryKey, type WorkSummary } from "@/lib/work";

export type AssignableUser = {
  id: string;
  full_name: string;
  role: string;
  role_name: string;
};

/** Open decisions and problems of the current user: sidebar badge and tab counts. */
export function useWorkSummary() {
  const can = useCan();
  return useQuery({
    queryKey: workSummaryKey,
    queryFn: () => apiJson<WorkSummary>("/api/v1/work/summary"),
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
    queryFn: () =>
      apiList<AssignableUser>(
        `/api/v1/users/assignable${purpose ? `?for=${purpose}` : ""}`,
      ),
    enabled: enabled && canSeeWork(can),
    retry: false,
  });
}
