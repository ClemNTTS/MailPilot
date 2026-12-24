"use client";

import type { Dispatch, SetStateAction } from "react";
import { Beaker, Check, Copy, Trash2 } from "lucide-react";

import { useTranslations } from "use-intl";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import type { CaseType } from "./types";
import type { CaseTypeActions } from "./use-case-type-actions";
import { versionState } from "./versions-card";

export function CaseTypeHeader({
  current,
  editable,
  manage,
  actions,
  unsaved,
  setDeleteDialog,
  setTestDialog,
}: {
  current: CaseType;
  editable: boolean;
  manage: boolean;
  actions: CaseTypeActions;
  /** The form holds changes the server does not: publishing now would leave them out. */
  unsaved: boolean;
  setDeleteDialog: Dispatch<SetStateAction<boolean>>;
  setTestDialog: Dispatch<SetStateAction<boolean>>;
}) {
  const t = useTranslations();
  const { publish, createVersion, removeType, duplicate } = actions;
  const state = versionState(current);
  return (
    <PageHeader
      eyebrow={t("caseTypes.detail.eyebrow", { version: current.version })}
      title={current.name}
      description={
        !manage
          ? t("caseTypes.detail.descriptionReadOnly")
          : state === "inForce"
            ? t("caseTypes.detail.descriptionPublished")
            : current.active_version == null
              ? state === "draft"
                ? t("caseTypes.detail.descriptionDraft")
                : t("caseTypes.detail.descriptionNeverInForce")
              : state === "draft"
                ? t("caseTypes.detail.descriptionDraftBeside", {
                    version: current.active_version,
                  })
                : t("caseTypes.detail.descriptionReplaced", {
                    version: current.active_version,
                  })
      }
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {editable && unsaved && (
            <p
              id="publish-blocked"
              className="basis-full text-right text-sm text-muted-foreground"
            >
              {t("caseTypes.detail.publishBlocked")}
            </p>
          )}
          <Badge
            variant={
              state === "inForce"
                ? "success"
                : state === "draft"
                  ? "secondary"
                  : "outline"
            }
          >
            {t("caseTypes.detail.versionState", {
              version: current.version,
              state: t(`caseTypes.status.${state}`),
            })}
          </Badge>
          {manage && (
            <>
              <Button
                variant="outline"
                aria-label={t("caseTypes.detail.deleteLabel")}
                onClick={() => {
                  removeType.reset();
                  setDeleteDialog(true);
                }}
              >
                <Trash2 data-icon="inline-start" />
                {t("common.delete")}
              </Button>
              <Button
                variant="outline"
                disabled={duplicate.isPending}
                onClick={() => duplicate.mutate()}
              >
                <Copy className="size-4" />
                {t("common.duplicate")}
              </Button>
              {editable ? (
                <>
                  <Button variant="outline" onClick={() => setTestDialog(true)}>
                    <Beaker className="size-4" />
                    {t("common.test")}
                  </Button>
                  <Button
                    disabled={publish.isPending || unsaved}
                    title={
                      unsaved ? t("caseTypes.detail.publishBlocked") : undefined
                    }
                    aria-describedby={unsaved ? "publish-blocked" : undefined}
                    onClick={() => publish.mutate()}
                  >
                    <Check className="size-4" />
                    {t("common.publish")}
                  </Button>
                </>
              ) : (
                <Button
                  disabled={createVersion.isPending}
                  onClick={() => createVersion.mutate()}
                >
                  <Copy className="size-4" />
                  {t("caseTypes.detail.newVersion")}
                </Button>
              )}
            </>
          )}
        </div>
      }
    />
  );
}
