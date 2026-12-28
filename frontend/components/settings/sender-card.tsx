"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleCheck,
  ExternalLink,
  MailCheck,
  Save,
  Send,
  Trash2,
} from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { ProviderLogo } from "@/components/provider-logo";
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
  domainOf,
  knownBy,
  passwordAgain,
  restored,
  savedView,
  stillOf,
  wellFormed,
  withSecurity,
  withService,
  type Provider,
  type Sender,
  type SenderForm,
  type View,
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
  const [view, setView] = useState<View>();
  const [notice, setNotice] = useState<Notice>();
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  // The services MailPilot knows the servers of. Read with the right to manage
  // mailboxes: without it, or without an answer, the server is typed by hand as before.
  const providers = useQuery({
    queryKey: ["mail-providers"],
    queryFn: () => api.get("/api/v1/mailboxes/providers"),
    retry: false,
  });
  const [detecting, setDetecting] = useState(false);
  const shown = useRef<Sender>(undefined);
  const form = view?.form;
  const address = form?.from_address ?? "";
  const known = providers.data;
  const failed = providers.isError;

  // What is saved, on arrival and after each saving. The services arriving later
  // change nothing a person has typed.
  useEffect(() => {
    if (!sender) return;
    const fresh = shown.current !== sender;
    shown.current = sender;
    setView((current) =>
      !current || fresh || !changed(current.form, sender)
        ? savedView(sender, known, failed)
        : current,
    );
  }, [sender, known, failed]);

  // An address typed: its service is read from it, and the server filled.
  useEffect(() => {
    if (!sender || !known) return;
    if (address.trim() === sender.from_address) {
      // Back to the saved address: back to its saved server.
      setView((current) => current && restored(current, sender, known));
      return;
    }
    const domain = domainOf(address);
    if (!domain) {
      // An address whose domain cannot be read here: nothing to guess, all to type.
      if (wellFormed(address))
        setView((current) => current && { ...current, byHand: true });
      return;
    }
    const take = (found: Provider | undefined) =>
      setView((current) => current && withService(current, found));
    const local = knownBy(known, domain);
    if (local) return take(local);
    // A company address says nothing by its name: ask who hosts the domain's mail.
    let cancelled = false;
    setDetecting(true);
    const timer = setTimeout(async () => {
      try {
        const found = await api.get("/api/v1/mailboxes/providers/detect", {
          query: { domain },
        });
        if (!cancelled) take(found.confidence > 0 ? found.provider : undefined);
      } catch {
        if (!cancelled) take(undefined);
      } finally {
        if (!cancelled) setDetecting(false);
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setDetecting(false);
    };
  }, [address, sender, known]);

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

  if (!sender || !view || !form) return <Skeleton className="h-64 w-full" />;

  const busy = save.isPending || trial.isPending || remove.isPending;
  const unsaved = changed(form, sender);
  const plain = form.security === "plain";
  const { service, byHand } = view;
  const again = passwordAgain(form, sender);
  const edit = (next: SenderForm) => {
    setNotice(undefined);
    setView({ ...view, form: next, service: stillOf(view.service, next) });
  };
  const text = (
    key: Exclude<keyof SenderForm, "security">,
    {
      label,
      ...props
    }: React.ComponentProps<typeof Input> & { label?: string } = {},
  ) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`sender-${key}`}>
        {label ?? t(`settings.sender.fields.${key}`)}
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
            <SenderService
              service={service}
              byHand={byHand}
              searching={detecting}
              unknown={
                known !== undefined &&
                unsaved &&
                !service &&
                form.host.trim() === "" &&
                wellFormed(address)
              }
              guided={!sender.configured || unsaved}
              onToggle={() => setView({ ...view, byHand: !byHand })}
            />
            {byHand && text("host", { placeholder: "smtp.exemple.fr" })}
            {byHand &&
              text("port", {
                type: "number",
                min: 1,
                max: 65535,
                inputMode: "numeric",
              })}
            <div className="flex flex-col gap-2 sm:col-span-2" hidden={!byHand}>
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
            {byHand && text("username", { disabled: plain })}
            {text("password", {
              label: service?.requires_app_password
                ? t("mailboxes.form.appPassword")
                : undefined,
              type: "password",
              autoComplete: "new-password",
              disabled: plain,
              placeholder:
                sender.has_password && !plain && !again
                  ? t("settings.sender.passwordKept")
                  : undefined,
            })}
          </div>
          <p id="sender-save-help" className="text-sm text-muted-foreground">
            {plain
              ? t("settings.sender.plainHelp")
              : again
                ? t("settings.sender.passwordAgain")
                : t("settings.sender.requiredHelp")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              aria-describedby="sender-save-help"
              disabled={
                busy ||
                detecting ||
                !complete(form) ||
                !unsaved ||
                (again && !form.password)
              }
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

/** The service read from the address, what it asks for, and the way to the server fields. */
export function SenderService({
  service,
  byHand,
  searching,
  unknown,
  guided,
  onToggle,
}: {
  service: Provider | undefined;
  byHand: boolean;
  searching: boolean;
  unknown: boolean;
  guided: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations();
  const steps = service?.setup_steps ?? [];
  return (
    <div className="flex flex-col gap-3 has-[>:only-child:empty]:hidden sm:col-span-2">
      {/* One region that stays: what it says changes, and is announced once. */}
      <div
        role="status"
        className={
          service && !searching
            ? "flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-sm"
            : "flex items-center gap-2 text-sm text-muted-foreground empty:hidden"
        }
      >
        {searching ? (
          <>
            <Spinner />
            {t("settings.sender.searching")}
          </>
        ) : service ? (
          <>
            <CircleCheck className="size-4 text-success" />
            {t.rich("mailboxes.form.service", {
              provider: () => (
                <>
                  <ProviderLogo
                    provider={service.id}
                    label={service.label}
                    className="size-6"
                  />
                  <strong>{service.label}</strong>
                </>
              ),
            })}
          </>
        ) : (
          unknown && t("settings.sender.unknownService")
        )}
      </div>
      {service && !searching && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="self-start"
          aria-expanded={byHand}
          onClick={onToggle}
        >
          {byHand
            ? t("settings.sender.hideServer")
            : t("settings.sender.showServer")}
        </Button>
      )}
      {service && !service.password_supported && (
        <Alert role="note">
          <AlertDescription>
            {t("settings.sender.passwordRefused", { provider: service.label })}
          </AlertDescription>
        </Alert>
      )}
      {service && guided && steps.length > 0 && (
        <div className="rounded-xl border bg-primary/5 p-4">
          <p className="text-sm font-medium">
            {steps.length > 1
              ? t("mailboxes.form.beforeContinuing")
              : t("mailboxes.form.whatYouNeed")}
          </p>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {service.setup_url && (
            <Button asChild size="sm" variant="outline" className="mt-3">
              <a href={service.setup_url} target="_blank" rel="noreferrer">
                {service.requires_app_password
                  ? t("mailboxes.form.createAppPassword")
                  : t("mailboxes.form.openProviderPage")}
                <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      )}
    </div>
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
