"use client";

import { Copy } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";

export function CodeBlock({ label, code }: { label: string; code: string }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
          }}
        >
          <Copy data-icon="inline-start" />
          {copied ? t("common.copied") : t("common.copy")}
        </Button>
      </div>
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
        {code}
      </pre>
    </div>
  );
}
