"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, MailCheck, Save, Send, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

import {
  bodyOf,
  changed,
  complete,
  formOf,
  withSecurity,
  type Sender,
  type SenderForm,
} from "./sender";

type Notice = { ok: boolean; text: string };
const SECURITIES = ["auto", "starttls", "ssl", "plain"] as const;
const REQUIRED = ["from_address", "host", "port"];

/** The SMTP account the application writes from: invitations, password links, alerts. */
export function SenderCard() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const { data: sender } = useQuery({
    queryKey: ["settings", "sender"],
    queryFn: () => api.get("/api/v1/settings/sender"),
  });
  const [form, setForm] = useState<SenderForm>();
  const [notice, setNotice] = useState<Notice>();
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sender) setForm(formOf(sender));
  }, [sender]);

  const fail = (error: Error) => setNotice({ ok: false, text: error.message });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["settings", "sender"] });

  const save = useMutation({
    mutationFn: (body: SenderForm) =>
      api.put("/api/v1/settings/sender", { body: bodyOf(body) }),
    onSuccess: async () => {
      setNotice({ ok: true, text: t("settings.sender.saved") });
      await refresh();
    },
    onError: fail,
  });
  const trial = useMutation({
    mutationFn: () => api.post("/api/v1/settings/sender/test"),
    onSuccess: async (data) => {
      setNotice({
        ok: true,
        text: t("settings.sender.trialSent", { recipient: data.recipient }),
      });
      await refresh();
    },
    onError: async (error: Error) => {
      fail(error);
      // A trial that failed takes the « verified » state away.
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete("/api/v1/settings/sender"),
    onSuccess: async () => {
      setAsking(false);
      setNotice({ ok: true, text: t("settings.sender.removed") });
      await refresh();
      // The button that was pressed is gone: the focus goes back to the form.
      first.current?.focus();
    },
    onError: (error: Error) => {
      setAsking(false);
      fail(error);
    },
  });

  if (!sender || !form) return <Skeleton className="h-64 w-full" />;

  const busy = save.isPending || trial.isPending || remove.isPending;
  const unsaved = changed(form, sender);
  const plain = form.security === "plain";
  const edit = (next: SenderForm) => {
    setNotice(undefined);
    setForm(next);
  };
  const text = (
    key: Exclude<keyof SenderForm, "security">,
    props: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`sender-${key}`}>
        {t(`settings.sender.fields.${key}`)}
        {REQUIRED.includes(key) && <span aria-hidden="true">{" *"}</span>}
      </Label>
      <Input
        id={`sender-${key}`}
        autoComplete="off"
        required={REQUIRED.includes(key)}
        value={form[key]}
        onChange={(event) => edit({ ...form, [key]: event.target.value })}
        {...props}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <MailCheck />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{t("settings.sender.title")}</CardTitle>
            <State sender={sender} />
          </div>
          <CardDescription>{t("settings.sender.description")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save.mutate(form);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {text("from_address", {
              ref: first,
              type: "email",
              placeholder: "mailpilot@exemple.fr",
            })}
            {text("from_name", { placeholder: "MailPilot" })}
            {text("host", { placeholder: "smtp.exemple.fr" })}
            {text("port", {
              type: "number",
              min: 1,
              max: 65535,
              inputMode: "numeric",
            })}
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="sender-security">
                {t("mailboxes.form.smtpSecurity")}
              </Label>
              <NativeSelect
                id="sender-security"
                value={form.security}
                onChange={(event: React.ChangeEvent<HTMLSelectElement>) =>
                  edit(
                    withSecurity(
                      form,
                      event.target.value as SenderForm["security"],
                    ),
                  )
                }
              >
                {SECURITIES.map((security) => (
                  <option key={security} value={security}>
                    {t(`mailboxes.form.smtpSecurityOptions.${security}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {/* Without authentication, there is nobody to sign in as. */}
            {text("username", { disabled: plain })}
            {text("password", {
              type: "password",
              autoComplete: "new-password",
              disabled: plain,
              placeholder:
                sender.has_password && !plain
                  ? t("settings.sender.passwordKept")
                  : undefined,
            })}
          </div>
          <p id="sender-save-help" className="text-sm text-muted-foreground">
            {plain
              ? t("settings.sender.plainHelp")
              : t("settings.sender.requiredHelp")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              aria-describedby="sender-save-help"
              disabled={busy || !complete(form) || !unsaved}
            >
              {save.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {t("common.save")}
            </Button>
            {sender.configured && (
              <Button
                type="button"
                variant="outline"
                aria-describedby="sender-trial-help"
                disabled={busy || unsaved}
                onClick={() => {
                  setNotice(undefined);
                  trial.mutate();
                }}
              >
                {trial.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Send data-icon="inline-start" />
                )}
                {t("settings.sender.trial")}
              </Button>
            )}
            {sender.configured && (
              <Button
                type="button"
                variant="outline"
                className="text-destructive sm:ml-auto"
                disabled={busy}
                onClick={() => setAsking(true)}
              >
                <Trash2 data-icon="inline-start" />
                {t("common.remove")}
              </Button>
            )}
          </div>
          {sender.configured && (
            <p id="sender-trial-help" className="text-sm text-muted-foreground">
              {unsaved
                ? t("settings.sender.saveBeforeTrial")
                : t("settings.sender.trialHelp")}
            </p>
          )}
        </form>

        {notice?.ok && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-success/30 bg-success/10 px-2.5 py-2 text-sm text-success"
          >
            <CircleCheck className="mt-0.5 size-4 shrink-0" />
            {notice.text}
          </p>
        )}
        {notice && !notice.ok && (
          <Alert variant="destructive">
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        )}
      </CardContent>

      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          if (!remove.isPending) setAsking(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings.sender.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.sender.confirmRemove")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                remove.mutate();
              }}
            >
              {t("settings.sender.removeConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Saved is not proven: only a trial that left says the account works. */
function State({ sender }: { sender: Sender }) {
  const t = useTranslations();
  if (!sender.configured)
    return (
      <Badge variant="secondary">{t("settings.sender.badgeNotSet")}</Badge>
    );
  return sender.verified ? (
    <Badge variant="success">{t("settings.sender.badgeVerified")}</Badge>
  ) : (
    <Badge variant="warning">{t("settings.sender.badgeToVerify")}</Badge>
  );
}
