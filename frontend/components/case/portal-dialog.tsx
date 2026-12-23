"use client";

import type { Dispatch, SetStateAction } from "react";
import { CircleAlert, CircleCheck, Copy, Link2, Trash2 } from "lucide-react";
import { useTranslations } from "use-intl";

import type { Detail } from "@/components/case/types";
import type {
  CaseMutations,
  CaseQueries,
} from "@/components/case/use-case-detail";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { linkStatusLabel } from "@/lib/case-labels";

export function PortalDialog({
  data,
  portalOpen,
  setPortalOpen,
  portalRecipient,
  setPortalRecipient,
  portalFields,
  setPortalFields,
  portalDocuments,
  setPortalDocuments,
  createdPortalUrl,
  createPortal,
  revokePortal,
  portalLinks,
}: {
  data: Detail;
  portalOpen: boolean;
  setPortalOpen: Dispatch<SetStateAction<boolean>>;
  portalRecipient: string;
  setPortalRecipient: Dispatch<SetStateAction<string>>;
  portalFields: string[];
  setPortalFields: Dispatch<SetStateAction<string[]>>;
  portalDocuments: string;
  setPortalDocuments: Dispatch<SetStateAction<string>>;
  createdPortalUrl: string;
  createPortal: CaseMutations["createPortal"];
  revokePortal: CaseMutations["revokePortal"];
  portalLinks: CaseQueries["portalLinks"];
}) {
  const t = useTranslations();
  return (
    <Dialog open={portalOpen} onOpenChange={setPortalOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("cases.detail.portal.title")}</DialogTitle>
          <DialogDescription>
            {t("cases.detail.portal.description")}
          </DialogDescription>
        </DialogHeader>
        {createPortal.error && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertDescription>{createPortal.error.message}</AlertDescription>
          </Alert>
        )}
        {createdPortalUrl ? (
          <Alert>
            <CircleCheck />
            <AlertTitle>{t("cases.detail.portal.ready")}</AlertTitle>
            <AlertDescription>
              <span className="block break-all">{createdPortalUrl}</span>
              <Button
                className="mt-3"
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(createdPortalUrl)}
              >
                <Copy data-icon="inline-start" />
                {t("cases.detail.portal.copyLink")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="portal-recipient">
                {t("cases.detail.portal.recipient")}
              </FieldLabel>
              <Input
                id="portal-recipient"
                type="email"
                value={portalRecipient}
                onChange={(event) => setPortalRecipient(event.target.value)}
              />
            </Field>
            <FieldSet>
              <FieldLegend variant="label">
                {t("cases.detail.portal.allowedFields")}
              </FieldLegend>
              <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                {data.values.map((field) => (
                  <Field key={field.key} orientation="horizontal">
                    <Checkbox
                      id={`portal-field-${field.key}`}
                      checked={portalFields.includes(field.key)}
                      onCheckedChange={(checked) =>
                        setPortalFields((current) =>
                          checked === true
                            ? [...current, field.key]
                            : current.filter((key) => key !== field.key),
                        )
                      }
                    />
                    <FieldLabel
                      htmlFor={`portal-field-${field.key}`}
                      className="font-normal"
                    >
                      {field.label}
                    </FieldLabel>
                  </Field>
                ))}
              </div>
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="portal-documents">
                {t("cases.detail.portal.documents")}
              </FieldLabel>
              <Input
                id="portal-documents"
                value={portalDocuments}
                onChange={(event) => setPortalDocuments(event.target.value)}
                placeholder={t("cases.detail.portal.documentsPlaceholder")}
              />
            </Field>
          </FieldGroup>
        )}
        {portalLinks.data?.length ? (
          <div className="flex flex-col gap-2 border-t pt-4">
            <p className="text-sm font-medium">
              {t("cases.detail.portal.previousLinks")}
            </p>
            {portalLinks.data.slice(0, 5).map((link) => (
              <div
                key={link.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
              >
                <div>
                  <p>{link.recipient_email}</p>
                  <p className="text-xs text-muted-foreground">
                    {linkStatusLabel(t, link.status).label} ·{" "}
                    {t("cases.detail.portal.uses", {
                      used: link.use_count,
                      max: link.max_uses,
                    })}
                  </p>
                </div>
                {link.status === "active" && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("cases.detail.portal.revoke")}
                    disabled={revokePortal.isPending}
                    onClick={() => revokePortal.mutate(link.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : null}
        {!createdPortalUrl && (
          <DialogFooter>
            <Button
              disabled={
                createPortal.isPending ||
                !portalRecipient ||
                (!portalFields.length && !portalDocuments.trim())
              }
              onClick={() => createPortal.mutate()}
            >
              <Link2 data-icon="inline-start" />
              {t("cases.detail.portal.generate")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
