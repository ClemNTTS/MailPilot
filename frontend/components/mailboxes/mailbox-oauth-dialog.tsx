"use client";

import { KeyRound, Pencil, ShieldCheck } from "lucide-react";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  oauthCompany,
  type Mailbox,
  type ProviderPreset,
} from "./mailbox-model";
import { type MailboxMutations } from "./use-mailbox-mutations";

export function MailboxOauthDialog({
  oauthMailbox,
  setOauthMailbox,
  oauthPreset,
  oauthStart,
  openEdit,
}: {
  oauthMailbox: Mailbox | undefined;
  setOauthMailbox: (value: Mailbox | undefined) => void;
  oauthPreset: ProviderPreset | undefined;
  oauthStart: MailboxMutations["oauthStart"];
  openEdit: (mailbox: Mailbox) => void;
}) {
  const t = useTranslations();

  return (
    <Dialog
      open={Boolean(oauthMailbox)}
      onOpenChange={(open) => !open && setOauthMailbox(undefined)}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("mailboxes.oauth.title")}</DialogTitle>
          <DialogDescription>
            {t("mailboxes.oauth.description", {
              email: oauthMailbox?.email_address ?? "",
            })}
          </DialogDescription>
        </DialogHeader>
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertTitle>{t("mailboxes.oauth.consentTitle")}</AlertTitle>
          <AlertDescription>
            {t("mailboxes.oauth.consentDescription")}
          </AlertDescription>
        </Alert>
        {oauthPreset && !oauthPreset.oauth_ready && (
          <Alert variant="destructive">
            <AlertTitle>{t("mailboxes.oauth.notReadyTitle")}</AlertTitle>
            <AlertDescription>
              {t.rich("mailboxes.oauth.notReadyDescription", {
                provider: oauthCompany(oauthPreset.oauth_provider),
                link: (chunks) => (
                  <a
                    className="font-medium underline"
                    href="/settings#connexions"
                  >
                    {chunks}
                  </a>
                ),
              })}
            </AlertDescription>
          </Alert>
        )}
        {oauthStart.error && (
          <Alert variant="destructive">
            <AlertDescription>{oauthStart.error.message}</AlertDescription>
          </Alert>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          {oauthPreset?.oauth_demo ? (
            <Button
              variant="outline"
              disabled={oauthStart.isPending}
              onClick={() =>
                oauthMailbox &&
                oauthStart.mutate({ mailbox: oauthMailbox, simulated: true })
              }
            >
              {t("mailboxes.oauth.demo")}
            </Button>
          ) : (
            <span />
          )}
          {oauthPreset && !oauthPreset.oauth_ready ? (
            <Button
              variant="outline"
              onClick={() => {
                const mailbox = oauthMailbox;
                setOauthMailbox(undefined);
                if (mailbox) openEdit(mailbox);
              }}
            >
              <Pencil className="size-4" />
              {t("mailboxes.oauth.usePassword")}
            </Button>
          ) : (
            <Button
              disabled={oauthStart.isPending}
              onClick={() =>
                oauthMailbox &&
                oauthStart.mutate({ mailbox: oauthMailbox, simulated: false })
              }
            >
              <KeyRound className="size-4" />
              {t("mailboxes.oauth.continue")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
