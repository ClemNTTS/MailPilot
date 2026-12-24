"use client";

import { MailCheck } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { AuthScreen } from "@/components/auth-screen";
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

/** Ask for a link to choose a new password. The answer never says whether the address
 *  has an account. */
export default function ForgotPassword() {
  const t = useTranslations();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) outcome.current?.focus();
  }, [sent]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(undefined);
    try {
      await api.post("/api/v1/auth/password/forgot", {
        body: { email: email.trim() },
      });
      setSent(true);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthScreen>
      <Card className="w-full max-w-md border-border/80 shadow-xl shadow-slate-900/8">
        <CardHeader className="pb-5">
          <CardTitle className="text-2xl">{t("login.forgot.title")}</CardTitle>
          {!sent && (
            <CardDescription>{t("login.forgot.intro")}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-5">
          {sent ? (
            <>
              <div
                ref={outcome}
                tabIndex={-1}
                role="status"
                className="flex items-start gap-3 text-sm outline-none"
              >
                <MailCheck className="mt-0.5 size-5 shrink-0 text-success" />
                <p>{t("login.forgot.sent", { email: email.trim() })}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setSent(false)}
              >
                {t("login.forgot.otherAddress")}
              </Button>
            </>
          ) : (
            <form method="post" className="space-y-5" onSubmit={submit}>
              <div className="space-y-2">
                <Label htmlFor="forgot-email">{t("login.email")}</Label>
                <Input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              {failure && (
                <Alert variant="destructive">
                  <AlertDescription>{failure}</AlertDescription>
                </Alert>
              )}
              <Button className="w-full" size="lg" disabled={pending}>
                {t("login.forgot.submit")}
              </Button>
            </form>
          )}
          <p className="text-center text-sm">
            <Link href="/login" className="underline underline-offset-4">
              {t("login.backToSignIn")}
            </Link>
          </p>
        </CardContent>
      </Card>
    </AuthScreen>
  );
}
