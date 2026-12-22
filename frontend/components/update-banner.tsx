"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpCircle, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { apiJson } from "@/app/api";
import { Button } from "@/components/ui/button";

type Version = { latest: string | null; update_available: boolean };

const storageKey = "mailpilot:update-dismissed";

/** Tells administrators, on every page, that a newer version has been published. */
export function UpdateBanner() {
  const t = useTranslations();
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => setDismissed(localStorage.getItem(storageKey)), []);
  const version = useQuery({
    queryKey: ["system", "version", "banner"],
    queryFn: () => apiJson<Version>("/api/v1/system/version"),
    retry: false,
    staleTime: 3_600_000,
  });
  const latest = version.data?.latest;
  if (!version.data?.update_available || !latest || dismissed === latest)
    return null;
  return (
    <div
      role="status"
      className="flex items-center gap-3 border-b bg-primary/10 px-4 py-2 text-sm"
    >
      <ArrowUpCircle className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        {t.rich("banners.update.message", {
          version: latest,
          link: (chunks) => (
            <Link className="font-medium underline" href="/settings">
              {chunks}
            </Link>
          ),
        })}
      </span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={t("banners.update.dismiss")}
        onClick={() => {
          localStorage.setItem(storageKey, latest);
          setDismissed(latest);
        }}
      >
        <X />
      </Button>
    </div>
  );
}
