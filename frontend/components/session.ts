"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { apiJson } from "@/app/api";
import { canFrom, type Can } from "@/lib/permissions";

/** Shape of `GET /api/v1/auth/me`. `role` is a key; `role_name` is what people read. */
export type SessionUser = {
  id: string;
  full_name: string;
  email: string;
  role: string;
  role_name: string;
  is_active: boolean;
  permissions: string[];
  /** Colour theme kept with the account; see `lib/themes`. */
  theme: string;
};

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: () => apiJson<SessionUser>("/api/v1/auth/me"),
  });
}

/** What the signed-in account may do. Everything is refused while the session loads. */
export function useCan(): Can {
  const permissions = useSession().data?.permissions;
  return useMemo(() => canFrom(permissions), [permissions]);
}
