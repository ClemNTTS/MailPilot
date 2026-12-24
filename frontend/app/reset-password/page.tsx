"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { AuthScreen } from "@/components/auth-screen";
import { NewPasswordFields } from "@/components/password/new-password-fields";
import { passwordProblem } from "@/components/password/rules";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import type { components } from "@/lib/api-schema";

type OpenedLink = components["schemas"]["LinkOut"];

/** Choose a password from a link received by e-mail: an invitation, or a reset. */
export default function ResetPassword() {
  const t = useTranslations();
  const [token, setToken] = useState<string>();
  const [link, setLink] = useState<OpenedLink>();
  const [refused, setRefused] = useState<string>();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  // A new link can be asked for only where the application can send one.
  const [canAskAgain, setCanAskAgain] = useState(false);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api
      .get("/api/v1/auth/options")
      .then((options) => setCanAskAgain(options.password_reset))
      .catch(() => undefined);
  }, []);
  // The form is gone: the keyboard and the screen reader land on what replaced it.
  useEffect(() => {
    if (done) outcome.current?.focus();
  }, [done]);

  useEffect(() => {
    // The secret sits after the « # »: the browser sent it to no server on the way
    // here. It leaves the address bar at once, so it is in no history either.
    const secret = new URLSearchParams(window.location.hash.slice(1)).get(
      "token",
    );
    window.history.replaceState(null, "", window.location.pathname);
    if (!secret) {
      setRefused(t("login.reset.noLink"));
      return;
    }
    setToken(secret);
    api
      .post("/api/v1/auth/password/link", { body: { token: secret } })
      .then(setLink)
      .catch((error: Error) => setRefused(error.message));
  }, [t]);

  const problem = passwordProblem(password, confirmation, {
    email: link?.email,
    name: link?.full_name,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || problem) return;
    setPending(true);
    setFailure(undefined);
    try {
      await api.post("/api/v1/auth/password/reset", {
        body: { token, new_password: password },
      });
      setDone(true);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  const invited = link?.purpose === "invitation";
  return (
    <AuthScreen>
      <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
        <CardHeader className="pb-5">
          <CardTitle className="text-2xl">
            {invited ? t("login.reset.welcome") : t("login.reset.title")}
          </CardTitle>
          {link && !done && (
            <CardDescription>
              {t(invited ? "login.reset.introInvited" : "login.reset.intro", {
                email: link.email,
              })}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-5">
          {done ? (
            <>
              <div
                ref={outcome}
                tabIndex={-1}
                role="status"
                className="flex items-start gap-3 text-sm outline-none"
              >
                <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" />
                <p>{t("login.reset.done")}</p>
              </div>
              <Button asChild className="w-full" size="lg">
                <Link href="/login">{t("login.submit")}</Link>
              </Button>
            </>
          ) : refused ? (
            <>
              <Alert variant="destructive">
                <AlertDescription>{refused}</AlertDescription>
              </Alert>
              <p className="text-sm text-muted-foreground">
                {t("login.reset.askAdministrator")}
              </p>
              {canAskAgain && (
                <Button asChild className="w-full" size="lg">
                  <Link href="/forgot-password">
                    {t("login.reset.askAgain")}
                  </Link>
                </Button>
              )}
              <p className="text-center text-sm">
                <Link href="/login" className="underline underline-offset-4">
                  {t("login.backToSignIn")}
                </Link>
              </p>
            </>
          ) : !link ? (
            <Spinner className="mx-auto size-6 text-muted-foreground" />
          ) : (
            <form method="post" className="space-y-5" onSubmit={submit}>
              <NewPasswordFields
                password={password}
                confirmation={confirmation}
                problem={problem}
                onPassword={setPassword}
                onConfirmation={setConfirmation}
              />
              {failure && (
                <Alert variant="destructive">
                  <AlertDescription>{failure}</AlertDescription>
                </Alert>
              )}
              <Button
                className="w-full"
                size="lg"
                disabled={pending || Boolean(problem)}
              >
                {t("login.reset.submit")}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthScreen>
  );
}
