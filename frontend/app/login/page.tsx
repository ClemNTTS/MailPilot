"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, LockKeyhole, Mail } from "lucide-react";
import { useMemo } from "react";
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
import { MailPilotMark } from "@/components/mailpilot-mark";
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
        form.setError("root", {
          message: t("login.error.credentials"),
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

  return (
    <div className="fixed inset-0 z-50 grid min-h-screen grid-cols-[minmax(0,1.1fr)_minmax(420px,.9fr)] bg-[#08182d] max-lg:grid-cols-1">
      <section className="relative flex overflow-hidden p-12 text-white max-lg:hidden">
        <div className="absolute -left-24 top-16 size-96 rounded-full bg-blue-500/20 blur-3xl" />
        <div className="absolute bottom-0 right-0 size-[30rem] rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="relative z-10 flex max-w-2xl flex-col justify-between">
          <div className="flex items-center gap-3">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-blue-600 text-white shadow-lg shadow-blue-500/30 ring-1 ring-white/20">
              <MailPilotMark className="size-8" />
            </div>
            <div>
              <p className="font-bold">MailPilot</p>
              <p className="text-xs uppercase tracking-[.16em] text-blue-200">
                {t("login.tagline")}
              </p>
            </div>
          </div>
          <div>
            <p className="mb-5 text-xs font-bold uppercase tracking-[.18em] text-blue-300">
              {t("login.eyebrow")}
            </p>
            <h1 className="max-w-xl text-5xl font-semibold leading-[1.08] tracking-[-.045em]">
              {t("login.headline")}
            </h1>
            <p className="mt-6 max-w-lg text-lg leading-relaxed text-slate-300">
              {t("login.pitch")}
            </p>
          </div>
          <p className="text-xs text-slate-500">{t("login.environment")}</p>
        </div>
      </section>
      <section className="grid place-items-center bg-background p-6">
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
                <Label htmlFor="password">{t("login.password")}</Label>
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
      </section>
    </div>
  );
}
