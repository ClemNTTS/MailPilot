"use client";

import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "use-intl";

import { apiJson } from "@/app/api";

type AiSettings = { current: { ready?: boolean } };

/**
 * Tells administrators, on every page, that no AI engine is set. It cannot be
 * dismissed: until one is chosen, incoming e-mails are not processed.
 */
export function AiEngineBanner() {
  const t = useTranslations();
  const settings = useQuery({
    queryKey: ["settings", "ai", "banner"],
    queryFn: () => apiJson<AiSettings>("/api/v1/settings/ai"),
    retry: false,
    staleTime: 60_000,
  });
  if (settings.data?.current.ready !== false) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-3 border-b bg-destructive/10 px-4 py-2 text-sm"
    >
      <TriangleAlert className="size-4 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1">
        {t.rich("banners.aiEngine.message", {
          link: (chunks) => (
            <Link className="font-medium underline" href="/settings#ai-engine">
              {chunks}
            </Link>
          ),
        })}
      </span>
    </div>
  );
}
