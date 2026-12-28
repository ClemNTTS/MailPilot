"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, LockKeyhole, Mail } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Spinner } from "@/components/ui/spinner";
import { api } from "../api";
import { AuthScreen } from "@/components/auth-screen";
import type { T } from "@/lib/i18n";

/** The form's rules, with their messages in the language of the screens. */
const loginSchema = (t: T) =>
  z.object({
    email: z.string().email(t("login.validation.email")),
    password: z.string().min(8, t("login.validation.password")),
  });
type LoginValues = z.infer<ReturnType<typeof loginSchema>>;

export default function Login() {
  const t = useTranslations();
  const schema = useMemo(() => loginSchema(t), [t]);
  const form = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  // A brand-new installation has no account to sign in with: the first visitor creates
  // it. The form waits for that answer so nobody sees a sign-in they cannot use.
  const [ready, setReady] = useState(false);
  // « Mot de passe oublié » is offered only where a link can be e-mailed.
  const [canReset, setCanReset] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    // Said once: the mark leaves the address, so a reload does not say it again.
    const query = new URLSearchParams(window.location.search);
    if (query.get("notice") === "new-password") {
      setChanged(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    api
      .get("/api/v1/auth/options")
      .then((options) => setCanReset(options.password_reset))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    let current = true;
    api
      .get("/api/v1/setup")
      .then((state) => {
        if (state.needs_setup) window.location.replace("/setup");
        else if (current) setReady(true);
      })
      .catch(() => current && setReady(true));
    return () => {
      current = false;
    };
  }, []);

  async function submit(values: LoginValues) {
    form.clearErrors("root");
    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!response.ok) {
        // A refusal for too many attempts must not read as a wrong password, and says
        // how long the wait is when the server knows.
        const body = await response.json().catch(() => ({}));
        const wait = Number(body?.detail?.retry_after) || 0;
        form.setError("root", {
          message:
            response.status !== 429
              ? t("login.error.credentials")
              : wait > 90
                ? t("login.error.waitMinutes", { count: Math.ceil(wait / 60) })
                : wait > 0
                  ? t("login.error.waitSeconds", { count: wait })
                  : t("login.error.tooMany"),
        });
        return;
      }
      const requestedPath = new URLSearchParams(window.location.search).get(
        "next",
      );
      const destination =
        requestedPath?.startsWith("/") && !requestedPath.startsWith("/login")
          ? requestedPath
          : "/dashboard";
      window.location.assign(destination);
    } catch {
      form.setError("root", {
        message: t("login.error.unavailable"),
      });
    }
  }

  if (!ready)
    return (
      <AuthScreen>
        <Spinner className="size-6 text-muted-foreground" />
      </AuthScreen>
    );
  return (
    <AuthScreen>
      <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
        <CardHeader className="pb-5">
          <CardTitle className="text-2xl">{t("login.welcome")}</CardTitle>
          <CardDescription>{t("login.intro")}</CardDescription>
        </CardHeader>
        <CardContent>
          {/* method="post": a submit before hydration must never put the
                password in the URL, the history or the access logs. */}
          <form
            method="post"
            className="space-y-5"
            onSubmit={form.handleSubmit(submit)}
          >
            {changed && (
              <Alert role="status">
                <AlertDescription>
                  {t("login.passwordChanged")}
                </AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="email">{t("login.email")}</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 size-4 text-muted-foreground" />
                <Input
                  id="email"
                  className="pl-9"
                  autoComplete="email"
                  type="email"
                  {...form.register("email")}
                />
              </div>
              {form.formState.errors.email && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.email.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.passwordLabel")}</Label>
              <div className="relative">
                <LockKeyhole className="absolute left-3 top-3 size-4 text-muted-foreground" />
                <Input
                  id="password"
                  className="pl-9"
                  autoComplete="current-password"
                  type="password"
                  {...form.register("password")}
                />
              </div>
              {form.formState.errors.password && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.password.message}
                </p>
              )}
              {canReset && (
                <p className="text-right text-sm">
                  <Link
                    href="/forgot-password"
                    className="underline underline-offset-4"
                  >
                    {t("login.forgotLink")}
                  </Link>
                </p>
              )}
            </div>
            {form.formState.errors.root && (
              <Alert className="border-red-200 bg-red-50">
                <AlertTitle className="text-red-800">
                  {t("login.error.title")}
                </AlertTitle>
                <AlertDescription className="text-red-700">
                  {form.formState.errors.root.message}
                </AlertDescription>
              </Alert>
            )}
            <Button
              className="w-full"
              size="lg"
              disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting
                ? t("login.pending")
                : t("login.submit")}{" "}
              <ArrowRight />
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthScreen>
  );
}
