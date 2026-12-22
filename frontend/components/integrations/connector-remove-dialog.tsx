"use client";

import type { UseMutationResult } from "@tanstack/react-query";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

import type { Connector } from "./types";

type Props = {
  removing: Connector | undefined;
  setRemoving: (value: Connector | undefined) => void;
  remove: UseMutationResult<void, Error, Connector>;
};

export function ConnectorRemoveDialog({
  removing,
  setRemoving,
  remove,
}: Props) {
  const t = useTranslations();
  return (
    <Dialog
      open={Boolean(removing)}
      onOpenChange={(open) => !open && setRemoving(undefined)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("integrations.remove.title", { name: removing?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t("integrations.remove.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setRemoving(undefined)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => removing && remove.mutate(removing)}
          >
            {remove.isPending && <Spinner data-icon="inline-start" />}
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
