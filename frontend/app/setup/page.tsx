"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { z } from "zod";

import { api } from "../api";
import type { components } from "@/lib/api-schema";
import { AuthScreen } from "@/components/auth-screen";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { T } from "@/lib/i18n";

const PASSWORD_LENGTH = 12;

/** The form's rules, with their messages in the language of the screens. */
const setupSchema = (t: T, tokenRequired: boolean) =>
  z.object({
    full_name: z.string().trim().min(1, t("setup.validation.name")),
    email: z.string().trim().email(t("setup.validation.email")),
    password: z
      .string()
      .min(
        PASSWORD_LENGTH,
        t("setup.validation.password", { count: PASSWORD_LENGTH }),
      ),
    organization_name: z.string().trim().max(200),
    setup_token: tokenRequired
      ? z.string().trim().min(1, t("setup.validation.token"))
      : z.string(),
  });
type SetupValues = z.infer<ReturnType<typeof setupSchema>>;

type SetupState = components["schemas"]["SetupStatusOut"];

/** A file name, a line to write, a command: said as such. An address may be long. */
const code = (chunks: ReactNode) => (
  <code className="break-all rounded bg-muted px-1 py-0.5 text-xs">
    {chunks}
  </code>
);

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Whether a declared address can be opened from this page's browser: same port, and both
 * on the machine itself. Anything else may lead nowhere (another port than the one
 * published, « localhost » read on another computer), so it is shown, not linked.
 */
function opensFromHere(address: string): boolean {
  try {
    const declared = new URL(address);
    return (
      declared.port === window.location.port &&
      LOOPBACK.includes(declared.hostname) &&
      LOOPBACK.includes(window.location.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * First run: the visitor who opens a brand-new installation creates its administrator
 * here. Once an account exists this page sends everyone to the sign-in.
 */
export default function Setup() {
  const t = useTranslations();
  const [state, setState] = useState<SetupState | "unreachable" | null>(null);
  const [visible, setVisible] = useState(false);
  const [refusedHere, setRefusedHere] = useState(false);
  const tokenRequired = typeof state === "object" && !!state?.token_required;
  const schema = useMemo(
    () => setupSchema(t, tokenRequired),
    [t, tokenRequired],
  );
  const form = useForm<SetupValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      full_name: "",
      email: "",
      password: "",
      organization_name: "",
      setup_token: "",
    },
  });
  const errors = form.formState.errors;

  useEffect(() => {
    let current = true;
    api
      .get("/api/v1/setup")
      .then((answer) => {
        if (!answer.needs_setup) window.location.replace("/login");
        else if (current) setState(answer);
      })
      .catch(() => current && setState("unreachable"));
    return () => {
      current = false;
    };
  }, []);
  // A first start takes a minute or two: keep asking rather than leave a dead page.
  useEffect(() => {
    if (state !== "unreachable") return;
    const retry = window.setTimeout(() => window.location.reload(), 5000);
    return () => window.clearTimeout(retry);
  }, [state]);

  async function submit(values: SetupValues) {
    form.clearErrors("root");
    try {
      const response = await fetch("/api/v1/setup", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      if (response.ok) {
        window.location.assign("/dashboard");
        return;
      }
      const body = await response.json().catch(() => ({}));
      // Not a reload: the page would come back the same, and say nothing again.
      if (body.code === "setup_wrong_address") {
        setRefusedHere(true);
        return;
      }
      if (body.code === "setup_needs_token") {
        window.location.reload();
        return;
      }
      if (body.code === "invalid_setup_token") {
        form.setError("setup_token", { message: t("setup.error.token") });
        form.setFocus("setup_token");
      } else if (body.code === "setup_already_done") {
        form.setError("root", { message: t("setup.error.done") });
      } else if (response.status === 429) {
        form.setError("root", { message: t("setup.error.tooMany") });
      } else {
        form.setError("root", { message: t("setup.error.generic") });
      }
    } catch {
      form.setError("root", { message: t("setup.error.unavailable") });
    }
  }

  if (state === null)
    return (
      <AuthScreen>
        <Spinner className="size-6 text-muted-foreground" />
      </AuthScreen>
    );
  if (state === "unreachable")
    return (
      <AuthScreen>
        <Alert className="max-w-md">
          <AlertTitle>{t("setup.starting.title")}</AlertTitle>
          <AlertDescription>
            <p>{t("setup.starting.description")}</p>
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => window.location.reload()}
            >
              {t("setup.starting.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      </AuthScreen>
    );
  // No code was set and this visitor is not on the installation's own network: nobody
  // creates the account from here. Most readers did not install MailPilot, so the page
  // releases them first, then tells the person who did what to do.
  if (state.locked) {
    return (
      <AuthScreen>
        <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
          <CardHeader className="pb-5">
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">
              {t("setup.eyebrow")}
            </p>
            <CardTitle
              className="text-2xl outline-none"
              role="heading"
              aria-level={1}
              tabIndex={-1}
              ref={(title) => title?.focus()}
            >
              {t("setup.locked.title")}
            </CardTitle>
            <CardDescription>{t("setup.locked.why")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <p>{t("setup.locked.notYou")}</p>
            <div className="flex flex-col gap-2">
              <p className="font-medium">{t("setup.locked.you")}</p>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
                <li>{t.rich("setup.locked.step1", { code })}</li>
                <li>{t.rich("setup.locked.step2", { code })}</li>
                <li>{t.rich("setup.locked.step3", { code })}</li>
              </ol>
            </div>
            <Button
              className="self-start"
              variant="outline"
              onClick={() => window.location.reload()}
            >
              {t("setup.locked.retry")}
            </Button>
          </CardContent>
        </Card>
      </AuthScreen>
    );
  }
  // The owner, on a page opened at an address MailPilot was not declared at (127.0.0.1
  // for localhost, another port, the machine's address on its network): the account is
  // refused there. Said before anything is typed, with the two ways out.
  const declared = state.open_at ?? [];
  const here = window.location.origin;
  if (refusedHere || (declared.length > 0 && !declared.includes(here))) {
    return (
      <AuthScreen>
        <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
          <CardHeader className="pb-5">
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">
              {t("setup.eyebrow")}
            </p>
            <CardTitle
              className="text-2xl outline-none"
              role="heading"
              aria-level={1}
              tabIndex={-1}
              ref={(title) => title?.focus()}
            >
              {t("setup.elsewhere.title")}
            </CardTitle>
            <CardDescription>
              {t.rich("setup.elsewhere.why", { code, here })}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <p>{t("setup.locked.notYou")}</p>
            {declared.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="font-medium">{t("setup.elsewhere.open")}</p>
                <ul className="flex flex-col gap-1.5">
                  {declared.map((address) => (
                    <li key={address}>
                      {opensFromHere(address) ? (
                        <a
                          className="rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          href={`${address}/setup`}
                        >
                          {address}
                        </a>
                      ) : (
                        code(address)
                      )}
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground">
                  {t("setup.elsewhere.nothing")}
                </p>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <p className="font-medium">{t("setup.elsewhere.keep")}</p>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
                <li>{t.rich("setup.locked.step1", { code })}</li>
                <li>{t.rich("setup.elsewhere.step2", { code, here })}</li>
                <li>{t.rich("setup.elsewhere.step3", { code })}</li>
              </ol>
            </div>
            <Button
              className="self-start"
              variant="outline"
              onClick={() => window.location.reload()}
            >
              {t("setup.locked.retry")}
            </Button>
          </CardContent>
        </Card>
      </AuthScreen>
    );
  }
  const done = errors.root?.message === t("setup.error.done");
  return (
    <AuthScreen>
      <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
        <CardHeader className="pb-5">
          <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">
            {t("setup.eyebrow")}
          </p>
          <CardTitle className="text-2xl" role="heading" aria-level={1}>
            {t("setup.title")}
          </CardTitle>
          <CardDescription>{t("setup.intro")}</CardDescription>
        </CardHeader>
        <CardContent>
          {/* method="post": a submit before hydration must never put the
              password in the URL, the history or the access logs. */}
          <form method="post" noValidate onSubmit={form.handleSubmit(submit)}>
            <FieldGroup>
              {tokenRequired && (
                <Field data-invalid={!!errors.setup_token}>
                  <FieldLabel htmlFor="setup_token">
                    {t("setup.token.label")}
                  </FieldLabel>
                  <Input
                    id="setup_token"
                    autoComplete="off"
                    autoFocus
                    aria-required
                    aria-describedby={
                      errors.setup_token
                        ? "setup_token-error"
                        : "setup_token-help"
                    }
                    aria-invalid={!!errors.setup_token}
                    {...form.register("setup_token")}
                  />
                  {!errors.setup_token && (
                    <FieldDescription id="setup_token-help">
                      {t("setup.token.help")}
                    </FieldDescription>
                  )}
                  <FieldError
                    id="setup_token-error"
                    errors={[errors.setup_token]}
                  />
                </Field>
              )}
              <Field data-invalid={!!errors.full_name}>
                <FieldLabel htmlFor="full_name">{t("setup.name")}</FieldLabel>
                <Input
                  id="full_name"
                  autoComplete="name"
                  autoFocus={!tokenRequired}
                  aria-required
                  aria-describedby={
                    errors.full_name ? "full_name-error" : undefined
                  }
                  aria-invalid={!!errors.full_name}
                  {...form.register("full_name")}
                />
                <FieldError id="full_name-error" errors={[errors.full_name]} />
              </Field>
              <Field data-invalid={!!errors.email}>
                <FieldLabel htmlFor="email">{t("setup.email")}</FieldLabel>
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  aria-required
                  aria-describedby={errors.email ? "email-error" : "email-help"}
                  aria-invalid={!!errors.email}
                  {...form.register("email")}
                />
                {!errors.email && (
                  <FieldDescription id="email-help">
                    {t("setup.emailHelp")}
                  </FieldDescription>
                )}
                <FieldError id="email-error" errors={[errors.email]} />
              </Field>
              <Field data-invalid={!!errors.password}>
                <FieldLabel htmlFor="password">
                  {t("setup.password")}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="password"
                    type={visible ? "text" : "password"}
                    autoComplete="new-password"
                    aria-required
                    aria-describedby={
                      errors.password ? "password-error" : "password-help"
                    }
                    aria-invalid={!!errors.password}
                    {...form.register("password")}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      type="button"
                      size="icon-xs"
                      aria-pressed={visible}
                      aria-label={t(
                        visible ? "setup.hidePassword" : "setup.showPassword",
                      )}
                      onClick={() => setVisible((shown) => !shown)}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {!errors.password && (
                  <FieldDescription id="password-help">
                    {t("setup.passwordHelp", { count: PASSWORD_LENGTH })}
                  </FieldDescription>
                )}
                <FieldError id="password-error" errors={[errors.password]} />
              </Field>
              <Field>
                <FieldLabel htmlFor="organization_name">
                  {t("setup.organization")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {t("setup.optional")}
                  </span>
                </FieldLabel>
                <Input
                  id="organization_name"
                  autoComplete="organization"
                  {...form.register("organization_name")}
                />
              </Field>
              {errors.root && (
                <Alert variant="destructive">
                  <AlertTitle>{t("setup.error.title")}</AlertTitle>
                  <AlertDescription>
                    <p>{errors.root.message}</p>
                    {done && (
                      <Button asChild className="mt-3" variant="outline">
                        <a href="/login">{t("setup.error.signIn")}</a>
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <Button
                className="w-full"
                size="lg"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting
                  ? t("setup.pending")
                  : t("setup.submit")}
                <ArrowRight data-icon="inline-end" />
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                {t("setup.after")}
              </p>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </AuthScreen>
  );
}
