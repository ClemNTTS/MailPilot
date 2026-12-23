"use client";

import { useTranslations } from "use-intl";

import type { Chunk, Procedure } from "@/components/procedures/procedure-model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

export function ProcedurePassagesDialog({
  selected,
  setSelected,
  chunks,
}: {
  selected: Procedure | undefined;
  setSelected: (procedure: Procedure | undefined) => void;
  chunks: { isPending: boolean; data?: { chunks: Chunk[] } };
}) {
  const t = useTranslations();
  return (
    <Dialog
      open={Boolean(selected)}
      onOpenChange={(open) => !open && setSelected(undefined)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("procedures.passages.title", { name: selected?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("procedures.passages.description")}
          </DialogDescription>
        </DialogHeader>
        {chunks.isPending ? (
          <Skeleton className="h-52 rounded-xl" />
        ) : (
          <div className="flex flex-col gap-3">
            {chunks.data?.chunks.map((chunk) => (
              <article key={chunk.id} className="rounded-xl border p-4">
                <p className="font-medium">
                  {chunk.page
                    ? t("procedures.passages.itemPage", {
                        index: chunk.chunk_index + 1,
                        page: chunk.page,
                      })
                    : t("procedures.passages.item", {
                        index: chunk.chunk_index + 1,
                      })}
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {chunk.content}
                </p>
              </article>
            ))}
            {!chunks.data?.chunks.length && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("procedures.passages.empty")}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
