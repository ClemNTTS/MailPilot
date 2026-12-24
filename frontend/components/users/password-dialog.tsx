"use client";

import { useMutation } from "@tanstack/react-query";
import { FormEvent, useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { components } from "@/lib/api-schema";

import {
  ProvisionalPassword,
  provisionalProblem,
} from "./provisional-password";

type Account = components["schemas"]["UserOut"];

/**
 * A new password for somebody else's account. By a single-use link when the application
 * can e-mail one; else by a provisional password the person changes at the next sign-in.
 * Either way, the sessions of the account are closed.
 */
export function PasswordDialog({
  account,
  links,
  returnFocusTo,
  onClose,
  onDone,
}: {
  /** The account concerned; none closes the dialog. */
  account: Account | null;
  links: boolean;
  returnFocusTo: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onDone: (message: string) => void | Promise<void>;
}) {
  const t = useTranslations();
  const [password, setPassword] = useState("");
  // By link when one can be sent; the administrator may still prefer to pass a password on.
  const [byLink, setByLink] = useState(links);
  const send = useMutation({
    mutationFn: (item: Account) =>
      byLink
        ? api
            .post("/api/v1/users/{user_id}/password-link", {
              path: { user_id: item.id },
            })
            .then((sent) =>
              t(`users.password.sent.${sent.purpose}`, {
                email: item.email,
                hours: sent.valid_hours,
              }),
            )
        : api
            .patch("/api/v1/users/{user_id}", {
              path: { user_id: item.id },
              body: { password },
            })
            .then(() => t("users.password.given", { name: item.full_name })),
    onSuccess: async (message) => {
      onClose();
      await onDone(message);
    },
  });
  const { reset } = send;
  useEffect(() => {
    if (!account) return;
    reset();
    setPassword("");
    setByLink(links);
  }, [account, links, reset]);

  const invited = Boolean(account?.invitation_pending);
  const ready =
    byLink ||
    (password !== "" &&
      !provisionalProblem(password, {
        email: account?.email,
        name: account?.full_name,
      }));
  return (
    <Dialog open={Boolean(account)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        {account && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (ready) send.mutate(account);
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  invited && byLink
                    ? "users.password.titleInvite"
                    : "users.password.title",
                  { name: account.full_name },
                )}
              </DialogTitle>
              <DialogDescription>
                {byLink
                  ? t(
                      invited
                        ? "users.password.textInvite"
                        : "users.password.textLink",
                      { email: account.email },
                    )
                  : t("users.password.textProvisional")}
              </DialogDescription>
            </DialogHeader>
            {!byLink && (
              <ProvisionalPassword
                id="account-password"
                value={password}
                about={{ email: account.email, name: account.full_name }}
                onChange={setPassword}
              />
            )}
            {links && (
              <Button
                type="button"
                variant="link"
                className="self-start px-0"
                onClick={() => setByLink(!byLink)}
              >
                {byLink
                  ? t("users.password.preferProvisional")
                  : t("users.password.preferLink")}
              </Button>
            )}
            {send.error && (
              <Alert variant="destructive">
                <AlertDescription>{send.error.message}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button disabled={send.isPending || !ready}>
                {byLink
                  ? t("users.password.submitLink")
                  : t("users.password.submitProvisional")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
