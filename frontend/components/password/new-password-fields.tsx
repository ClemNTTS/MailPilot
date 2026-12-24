"use client";

import { useTranslations } from "use-intl";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { PasswordProblem } from "./rules";

/** The password being chosen and its confirmation: the rule said before, and each problem
 *  said under the field it is about, once something was typed there. */
export function NewPasswordFields({
  password,
  confirmation,
  problem,
  onPassword,
  onConfirmation,
}: {
  password: string;
  confirmation: string;
  problem: PasswordProblem;
  onPassword: (value: string) => void;
  onConfirmation: (value: string) => void;
}) {
  const t = useTranslations();
  const first =
    password !== "" && (problem === "tooShort" || problem === "obvious")
      ? problem
      : null;
  const second = confirmation !== "" && problem === "mismatch";
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="new-password">{t("login.password.new")}</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          aria-describedby="new-password-rule new-password-problem"
          aria-invalid={Boolean(first)}
          value={password}
          onChange={(event) => onPassword(event.target.value)}
        />
        <p id="new-password-rule" className="text-xs text-muted-foreground">
          {t("login.password.rule")}
        </p>
        <p
          id="new-password-problem"
          aria-live="polite"
          className="text-xs text-destructive empty:hidden"
        >
          {first ? t(`login.password.problems.${first}`) : ""}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="new-password-again">{t("login.password.again")}</Label>
        <Input
          id="new-password-again"
          type="password"
          autoComplete="new-password"
          aria-describedby="new-password-mismatch"
          aria-invalid={second}
          value={confirmation}
          onChange={(event) => onConfirmation(event.target.value)}
        />
        <p
          id="new-password-mismatch"
          aria-live="polite"
          className="text-xs text-destructive empty:hidden"
        >
          {second ? t("login.password.problems.mismatch") : ""}
        </p>
      </div>
    </>
  );
}
