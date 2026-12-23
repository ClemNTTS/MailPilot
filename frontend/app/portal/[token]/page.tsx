"use client";

import { use, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  FileUp,
  LockKeyhole,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useLocale, useTranslations } from "use-intl";

import { api, apiJson } from "../../api";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { MailPilotMark } from "@/components/mailpilot-mark";
import type { components } from "@/lib/api-schema";
import { intlLocale } from "@/lib/i18n";

/** The portal with its upload limits spelled out (see the CONTRACT note where it is read). */
type PortalContext = Omit<
  components["schemas"]["PublicPortalContext"],
  "constraints"
> & {
  constraints: {
    max_file_size_mb: number;
    accepted_formats: string[];
  };
};
type Upload = components["schemas"]["PublicPortalAttachmentIn"];
type SubmissionPayload = {
  values: Record<string, string>;
  files: File[];
  /** Nothing is sent before the person has ticked the box. */
  confirmed: true;
};

async function encodeFile(file: File, readError: string): Promise<Upload> {
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(readError));
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
    reader.readAsDataURL(file);
  });
  return {
    filename: file.name,
    mime_type: file.type || "application/octet-stream",
    content_base64: content,
  };
}

export default function PublicPortalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const context = useQuery({
    queryKey: ["public-portal", token],
    queryFn: () =>
      // CONTRACT: GET /api/v1/public/portal/{token} — constraints is a free dict; the screen reads constraints.max_file_size_mb and constraints.accepted_formats
      apiJson<PortalContext>(
        `/api/v1/public/portal/${encodeURIComponent(token)}`,
      ),
    retry: false,
  });
  const submission = useMutation({
    mutationFn: async (payload: SubmissionPayload) => {
      const attachments = await Promise.all(
        payload.files.map((file) => encodeFile(file, t("portal.readError"))),
      );
      return api.post("/api/v1/public/portal/{token}/submit", {
        path: { token },
        body: {
          fields: payload.values,
          attachments,
          confirmed: payload.confirmed,
        },
      });
    },
  });

  if (submission.data)
    return (
      <PublicShell>
        <Card className="mx-auto max-w-xl text-center">
          <CardContent className="space-y-5 py-12">
            <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-success/10 text-success">
              <CheckCircle2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold">
                {t("portal.done.title")}
              </h1>
              <p className="mt-2 text-muted-foreground">
                {submission.data.message}
              </p>
            </div>
            <Badge variant="outline">
              {t("portal.done.reference", {
                reference: submission.data.reference,
              })}
            </Badge>
            <p className="text-sm text-muted-foreground">
              {t("portal.done.close")}
            </p>
          </CardContent>
        </Card>
      </PublicShell>
    );

  return (
    <PublicShell>
      {context.isPending ? (
        <Card className="mx-auto max-w-3xl">
          <CardContent className="py-16 text-center text-muted-foreground">
            {t("portal.checking")}
          </CardContent>
        </Card>
      ) : context.error || !context.data?.available ? (
        <Card className="mx-auto max-w-xl">
          <CardContent className="space-y-4 py-12 text-center">
            <LockKeyhole className="mx-auto size-12 text-muted-foreground" />
            <h1 className="text-2xl font-semibold">
              {t("portal.unavailable.title")}
            </h1>
            <p className="text-muted-foreground">
              {t("portal.unavailable.description")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="mx-auto max-w-3xl space-y-5">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Badge>{context.data.reference}</Badge>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock3 className="size-3.5" />
                  {t("portal.validUntil", {
                    date: new Date(
                      context.data.expires_at || "",
                    ).toLocaleString(locale),
                  })}
                </span>
              </div>
              <CardTitle className="pt-2">{context.data.title}</CardTitle>
              <CardDescription>{t("portal.intro")}</CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("portal.fields.title")}</CardTitle>
              <CardDescription>
                {t("portal.fields.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              {(context.data.fields ?? []).map((field) => (
                <div className="space-y-2" key={field.key}>
                  <Label htmlFor={`field-${field.key}`}>
                    {field.label}
                    {field.required ? " *" : ""}
                  </Label>
                  <Input
                    id={`field-${field.key}`}
                    type={field.field_type === "email" ? "email" : "text"}
                    required={field.required}
                    defaultValue={field.value || ""}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    {field.description}
                  </p>
                </div>
              ))}
              {!context.data.fields?.length && (
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  {t("portal.fields.none")}
                </p>
              )}
            </CardContent>
          </Card>

          {(context.data.requested_documents?.length ?? 0) > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{t("portal.documents.title")}</CardTitle>
                <CardDescription>
                  {context.data.requested_documents?.join(", ")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Label
                  htmlFor="portal-files"
                  className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center hover:bg-muted/40"
                >
                  <FileUp className="size-8 text-primary" />
                  <span className="font-medium">
                    {t("portal.documents.select")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t("portal.documents.constraints", {
                      formats:
                        context.data.constraints.accepted_formats.join(", "),
                      size: context.data.constraints.max_file_size_mb,
                    })}
                  </span>
                </Label>
                <Input
                  id="portal-files"
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) =>
                    setFiles(Array.from(event.target.files || []))
                  }
                />
                {files.map((file) => (
                  <p className="text-sm" key={`${file.name}-${file.size}`}>
                    {t("portal.documents.file", {
                      name: file.name,
                      size: Math.ceil(file.size / 1024),
                    })}
                  </p>
                ))}
              </CardContent>
            </Card>
          )}

          {submission.error && (
            <Alert variant="destructive">
              <AlertTitle>{t("portal.error.title")}</AlertTitle>
              <AlertDescription>{submission.error.message}</AlertDescription>
            </Alert>
          )}
          <Card>
            <CardContent className="space-y-4 pt-6">
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                {t("portal.confirm")}
              </label>
              <Button
                className="w-full"
                size="lg"
                disabled={!confirmed || submission.isPending}
                // The button is off until the box is ticked: `confirmed` is true here.
                onClick={() =>
                  submission.mutate({ values, files, confirmed: true })
                }
              >
                <Send className="size-4" />
                {submission.isPending
                  ? t("portal.pending")
                  : t("portal.submit")}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </PublicShell>
  );
}

function PublicShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[radial-gradient(circle_at_20%_10%,rgba(59,130,246,.14),transparent_32%),linear-gradient(180deg,#f8fbff,#eef4fb)] px-4 py-8 sm:py-12">
      <header className="mx-auto mb-8 flex max-w-3xl items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <MailPilotMark className="size-7" />
          </div>
          <div>
            <p className="font-bold">MailPilot</p>
            <p className="text-xs text-muted-foreground">
              {t("portal.shell.subtitle")}
            </p>
          </div>
        </div>
        <span className="flex items-center gap-1 text-xs text-success">
          <ShieldCheck className="size-4" />
          {t("portal.shell.encrypted")}
        </span>
      </header>
      {children}
    </div>
  );
}
