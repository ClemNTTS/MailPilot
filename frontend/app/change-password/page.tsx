"use client";

import { FormEvent, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { AuthScreen } from "@/components/auth-screen";
import { NewPasswordFields } from "@/components/password/new-password-fields";
import { passwordProblem } from "@/components/password/rules";
import { useSession } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

async function signOut(next: string) {
  await api.post("/api/v1/auth/logout").catch(() => undefined);
  window.location.assign(next);
}

/** The first screen of an account whose password somebody else chose: nothing else opens
 *  until the person has chosen their own. */
export default function ChangePassword() {
  const t = useTranslations();
  const session = useSession();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);

  const problem =
    password !== "" && password === current
      ? "same"
      : passwordProblem(password, confirmation, {
          email: session.data?.email,
          name: session.data?.full_name,
        });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem) return;
    setPending(true);
    setFailure(undefined);
    try {
      await api.post("/api/v1/auth/password", {
        body: { current_password: current, new_password: password },
      });
      // The server closed every session of the account: sign in with the new password.
      await signOut("/login?notice=new-password");
    } catch (error) {
      setFailure((error as Error).message);
      setPending(false);
    }
  }

  return (
    <AuthScreen>
      <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
        <CardHeader className="pb-5">
          <CardTitle className="text-2xl">{t("login.change.title")}</CardTitle>
          <CardDescription>{t("login.change.intro")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" className="space-y-5" onSubmit={submit}>
            <div className="space-y-2">
              <Label htmlFor="current-password">
                {t("login.change.current")}
              </Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                required
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
              />
            </div>
            <NewPasswordFields
              password={password}
              confirmation={confirmation}
              problem={problem === "same" ? null : problem}
              onPassword={setPassword}
              onConfirmation={setConfirmation}
            />
            {(failure || problem === "same") && (
              <Alert variant="destructive">
                <AlertDescription>
                  {failure ?? t("login.change.same")}
                </AlertDescription>
              </Alert>
            )}
            <Button
              className="w-full"
              size="lg"
              disabled={pending || current === "" || Boolean(problem)}
            >
              {t("login.change.submit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => signOut("/login")}
            >
              {t("login.change.signOut")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthScreen>
  );
}
