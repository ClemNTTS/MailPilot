"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

import { CodeBlock } from "./code-block";
import { megabytes } from "./connector-utils";
import type { Connector, Example } from "./types";

const verification = `import hashlib, hmac, time

def vient_de_mailpilot(secret: str, headers, corps_brut: bytes) -> bool:
    horodatage = headers["x-mailpilot-timestamp"]
    attendu = "sha256=" + hmac.new(
        secret.encode(), horodatage.encode() + b"." + corps_brut, hashlib.sha256
    ).hexdigest()
    recent = abs(time.time() - int(horodatage)) < 300
    return recent and hmac.compare_digest(
        attendu, headers["x-mailpilot-signature"]
    )`;
const extraction = `import base64, hashlib

document = corps["document"]
fichier = base64.b64decode(document["content"])
assert hashlib.sha256(fichier).hexdigest() == document["sha256"]`;

type Props = {
  guide: Connector | undefined;
  setGuide: (value: Connector | undefined) => void;
  example: UseQueryResult<Example>;
};

export function ConnectorGuideDialog({ guide, setGuide, example }: Props) {
  const t = useTranslations();
  return (
    <Dialog
      open={Boolean(guide)}
      onOpenChange={(open) => !open && setGuide(undefined)}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("integrations.list.guide")}</DialogTitle>
          <DialogDescription>
            {t("integrations.guide.description", { name: guide?.name ?? "" })}
          </DialogDescription>
        </DialogHeader>
        {example.isLoading || !example.data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <CodeBlock
              label={t("integrations.guide.headers")}
              code={Object.entries(example.data.headers)
                .map(([key, value]) => `${key}: ${value}`)
                .join("\n")}
            />
            <CodeBlock
              label={t("integrations.guide.body")}
              code={JSON.stringify(example.data.body, null, 2)}
            />
            {guide?.payload_kind === "document" && (
              <CodeBlock
                label={t("integrations.guide.extract", {
                  limit: String(megabytes(example.data.max_document_bytes)),
                })}
                code={extraction}
              />
            )}
            {example.data.signed ? (
              <CodeBlock
                label={t("integrations.guide.verify")}
                code={verification}
              />
            ) : (
              <Alert>
                <AlertDescription>
                  {t("integrations.guide.noSecret")}
                </AlertDescription>
              </Alert>
            )}
            <p className="text-sm text-muted-foreground">
              {t.rich("integrations.guide.signature", {
                code: (chunks) => <code>{chunks}</code>,
              })}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
