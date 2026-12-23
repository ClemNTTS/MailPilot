"use client";

import { cn } from "@/lib/utils";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "use-intl";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  const t = useTranslations();
  return (
    <Loader2Icon
      data-slot="spinner"
      role="status"
      aria-label={t("ui.loading")}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
