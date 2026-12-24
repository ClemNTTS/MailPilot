"use client";

import { useMutation } from "@tanstack/react-query";
import { KeyRound, MailPlus } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { withinReach } from "@/lib/permissions";

import {
  ProvisionalPassword,
  provisionalProblem,
} from "./provisional-password";
import { RoleAbilities, RoleIcon } from "./role-abilities";
import { roleName, type RolesResponse } from "./roles";

type Roles = RolesResponse;
type Way = "invitation" | "provisional";

/**
 * A new account. With a sending account for the application the person is invited to
 * choose their password; without one, or by choice, the administrator gives a provisional
 * password that has to be changed at the first sign-in.
 */
export function CreateAccountDialog({
  open,
  onOpenChange,
  roles,
  links,
  returnFocusTo,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: Roles | undefined;
  /** The application can e-mail a link to choose a password. */
  links: boolean;
  /** What opened the dialog: the keyboard goes back to it when the dialog closes. */
  returnFocusTo: React.RefObject<HTMLElement | null>;
  onCreated: (message: string) => void | Promise<void>;
}) {
  const t = useTranslations();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("operator");
  const [way, setWay] = useState<Way>("provisional");
  const [password, setPassword] = useState("");

  const create = useMutation({
    mutationFn: () =>
      api.post("/api/v1/users", {
        body: {
          full_name: fullName.trim(),
          email: email.trim(),
          role,
          password: way === "provisional" ? password : undefined,
        },
      }),
    onSuccess: async (made) => {
      onOpenChange(false);
      await onCreated(
        made.invitation_pending
          ? t("users.invited", { email: made.email })
          : t("users.createdProvisional"),
      );
    },
  });
  const { reset } = create;
  // Opened again: an empty form, and the invitation when it can be sent.
  useEffect(() => {
    if (!open) return;
    reset();
    setFullName("");
    setEmail("");
    setRole("operator");
    setPassword("");
    setWay(links ? "invitation" : "provisional");
  }, [open, links, reset]);

  const grantable = new Set(roles?.grantable ?? []);
  const picked = roles?.items.find((item) => item.key === role);
  const ready =
    fullName.trim().length >= 2 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    Boolean(picked) &&
    (way === "invitation" ||
      (password !== "" &&
        !provisionalProblem(password, { email, name: fullName })));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (ready) create.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t("users.form.title")}</DialogTitle>
            <DialogDescription>{t("users.form.description")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="user-name">{t("users.form.fullName")}</Label>
            <Input
              id="user-name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="user-email">{t("users.form.email")}</Label>
            <Input
              id="user-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              {t("users.form.firstPassword")}
            </legend>
            {(["invitation", "provisional"] as const).map((choice) => {
              const Icon = choice === "invitation" ? MailPlus : KeyRound;
              const offered = choice === "provisional" || links;
              return (
                <label
                  key={choice}
                  className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/5 has-disabled:opacity-60"
                >
                  <input
                    type="radio"
                    name="user-first-password"
                    className="mt-1"
                    checked={way === choice}
                    disabled={!offered}
                    onChange={() => setWay(choice)}
                  />
                  <span className="flex flex-col gap-0.5 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <Icon className="size-4" />
                      {t(`users.form.ways.${choice}.title`)}
                    </span>
                    <span className="text-muted-foreground">
                      {offered
                        ? t(`users.form.ways.${choice}.text`)
                        : t("users.form.ways.invitation.unavailable")}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {way === "provisional" && (
            <ProvisionalPassword
              id="user-password"
              value={password}
              about={{ email, name: fullName }}
              onChange={setPassword}
            />
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="user-role">{t("users.form.role")}</Label>
            <NativeSelect
              id="user-role"
              value={role}
              onChange={(event: React.ChangeEvent<HTMLSelectElement>) =>
                setRole(event.target.value)
              }
            >
              {roles?.items.map((item) => (
                <option
                  key={item.key}
                  value={item.key}
                  disabled={!withinReach(item.permissions, grantable)}
                >
                  {roleName(t, item.key, item.name)}
                </option>
              ))}
            </NativeSelect>
            {picked && roles && (
              <div
                role="region"
                aria-live="polite"
                aria-label={t("users.abilities.title", {
                  name: roleName(t, picked.key, picked.name),
                })}
                className="rounded-lg border bg-muted/30 p-3"
              >
                <p className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <RoleIcon roleKey={picked.key} className="size-4" />
                  {t("users.abilities.title", {
                    name: roleName(t, picked.key, picked.name),
                  })}
                </p>
                <RoleAbilities role={picked} catalogue={roles.permissions} />
              </div>
            )}
          </div>
          {/* Next to the button that was pressed: the form is longer than the screen. */}
          {create.error && (
            <Alert variant="destructive">
              <AlertDescription>{create.error.message}</AlertDescription>
            </Alert>
          )}
          {!ready && (
            <p id="user-create-help" className="text-sm text-muted-foreground">
              {t("users.form.incomplete")}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              aria-describedby={ready ? undefined : "user-create-help"}
              disabled={create.isPending || !ready}
            >
              {way === "invitation"
                ? t("users.form.submitInvitation")
                : t("users.form.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
