"use client";

import { Dices } from "lucide-react";
import { useTranslations } from "use-intl";

import { MIN_LENGTH, passwordProblem } from "@/components/password/rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Sixteen characters drawn by the browser, in groups that are easy to read aloud. */
export function generated(): string {
  const drawn = crypto.getRandomValues(new Uint32Array(16));
  const text = Array.from(drawn, (value) => LETTERS[value % LETTERS.length]);
  return [0, 4, 8, 12].map((at) => text.slice(at, at + 4).join("")).join("-");
}

/** Why a provisional password cannot be given, if anything. */
export function provisionalProblem(
  password: string,
  about: { email?: string; name?: string },
) {
  const problem = passwordProblem(password, password, about);
  return password === "" ? null : problem;
}

/**
 * A password the administrator passes on themselves. Shown as typed: they have to read
 * it to somebody, and the person replaces it at their first sign-in.
 */
export function ProvisionalPassword({
  id,
  value,
  about,
  onChange,
}: {
  id: string;
  value: string;
  about: { email?: string; name?: string };
  onChange: (value: string) => void;
}) {
  const t = useTranslations();
  const problem = provisionalProblem(value, about);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("users.form.password")}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="text"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 font-mono"
          aria-describedby={`${id}-help`}
          aria-invalid={Boolean(problem)}
          minLength={MIN_LENGTH}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => onChange(generated())}
        >
          <Dices data-icon="inline-start" />
          {t("users.form.generate")}
        </Button>
      </div>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        {t("users.form.passwordHelp")}
      </p>
      <p aria-live="polite" className="text-sm text-destructive empty:hidden">
        {problem ? t(`login.password.problems.${problem}`) : ""}
      </p>
    </div>
  );
}
