"use client";

import { type UseQueryResult } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { type Dispatch, type SetStateAction } from "react";
import { useTranslations } from "use-intl";

import { ProviderLogo } from "@/components/provider-logo";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { type ProviderPreset } from "./mailbox-model";

export function MailboxProviderSection({
  recognised,
  selectedProvider,
  selectedProviderId,
  detectionMessage,
  emailAddress,
  detecting,
  chooserOpen,
  setChooserOpen,
  providers,
  applyProvider,
}: {
  recognised: boolean;
  selectedProvider: ProviderPreset | undefined;
  selectedProviderId: string;
  detectionMessage: string;
  emailAddress: string;
  detecting: boolean;
  chooserOpen: boolean;
  setChooserOpen: Dispatch<SetStateAction<boolean>>;
  providers: UseQueryResult<ProviderPreset[]>;
  applyProvider: (provider: ProviderPreset) => void;
}) {
  const t = useTranslations();

  return (
    <>
      {recognised && selectedProvider ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-sm"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-success" />
            {t.rich("mailboxes.form.service", {
              provider: () => (
                <>
                  <ProviderLogo
                    provider={selectedProvider.id}
                    label={selectedProvider.label}
                    className="size-6"
                  />
                  <strong>{selectedProvider.label}</strong>
                </>
              ),
            })}
            {detectionMessage && (
              <span className="text-xs text-muted-foreground">
                {detectionMessage}
              </span>
            )}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setChooserOpen((value) => !value)}
          >
            {t("mailboxes.form.wrongService")}
          </Button>
        </div>
      ) : (
        emailAddress.includes("@") &&
        !detecting && (
          <p className="text-sm text-muted-foreground">
            {t("mailboxes.form.notRecognised")}
          </p>
        )
      )}

      {(chooserOpen ||
        (!recognised && emailAddress.includes("@") && !detecting)) && (
        <section className="space-y-2">
          <Label>{t("mailboxes.form.whichService")}</Label>
          {providers.isPending ? (
            <Skeleton className="h-20 rounded-xl" />
          ) : (
            <div className="grid gap-2 sm:grid-cols-3">
              {providers.data?.map((provider) => (
                <button
                  type="button"
                  key={provider.id}
                  aria-label={t("mailboxes.form.chooseProvider", {
                    provider: provider.label,
                  })}
                  aria-pressed={selectedProviderId === provider.id}
                  onClick={() => applyProvider(provider)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium transition-all ${
                    selectedProviderId === provider.id && recognised
                      ? "border-primary bg-primary/8 ring-2 ring-primary/15"
                      : "bg-background/70 hover:border-primary/40 hover:bg-accent/40"
                  }`}
                >
                  <ProviderLogo
                    provider={provider.id}
                    label={provider.id === "custom" ? "…" : provider.label}
                    className="size-6"
                  />
                  {provider.id === "custom"
                    ? t("mailboxes.form.otherService")
                    : provider.label}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
