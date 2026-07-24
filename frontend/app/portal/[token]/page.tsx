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

import { apiJson } from "../../api";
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

type PortalField = {
  key: string;
  label: string;
  description: string;
  field_type: string;
  required: boolean;
  value?: string;
};
type PortalContext = {
  available: boolean;
  reference?: string;
  title?: string;
  expires_at?: string;
  remaining_uses: number;
  fields: PortalField[];
  requested_documents: string[];
  constraints: {
    max_file_size_mb: number;
    accepted_formats: string[];
  };
};
type Upload = {
  filename: string;
  mime_type: string;
  content_base64: string;
};
type SubmissionPayload = {
  values: Record<string, string>;
  files: File[];
  confirmed: boolean;
};

async function encodeFile(file: File): Promise<Upload> {
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Impossible de lire le fichier."));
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
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const context = useQuery({
    queryKey: ["public-portal", token],
    queryFn: () =>
      apiJson<PortalContext>(
        `/api/v1/public/portal/${encodeURIComponent(token)}`,
      ),
    retry: false,
  });
  const submission = useMutation({
    mutationFn: async (payload: SubmissionPayload) => {
      const attachments = await Promise.all(payload.files.map(encodeFile));
      return apiJson<{ reference: string; message: string }>(
        `/api/v1/public/portal/${encodeURIComponent(token)}/submit`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fields: payload.values,
            attachments,
            confirmed: payload.confirmed,
          }),
        },
      );
    },
  });

  if (submission.data)
    return (
      <PublicShell>
        <Card className="mx-auto max-w-xl text-center">
          <CardContent className="space-y-5 py-12">
            <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="size-8" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold">Envoi confirmé</h1>
              <p className="mt-2 text-muted-foreground">
                {submission.data.message}
              </p>
            </div>
            <Badge variant="outline">
              Référence {submission.data.reference}
            </Badge>
            <p className="text-sm text-muted-foreground">
              Vous pouvez maintenant fermer cette page.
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
            Vérification du lien sécurisé…
          </CardContent>
        </Card>
      ) : context.error || !context.data?.available ? (
        <Card className="mx-auto max-w-xl">
          <CardContent className="space-y-4 py-12 text-center">
            <LockKeyhole className="mx-auto size-12 text-muted-foreground" />
            <h1 className="text-2xl font-semibold">Lien indisponible</h1>
            <p className="text-muted-foreground">
              Ce lien est invalide, expiré, révoqué ou a déjà été utilisé.
              Demandez un nouveau lien à votre interlocuteur.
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
                  Valable jusqu’au{" "}
                  {new Date(context.data.expires_at || "").toLocaleString(
                    "fr-FR",
                  )}
                </span>
              </div>
              <CardTitle className="pt-2">{context.data.title}</CardTitle>
              <CardDescription>
                Complétez uniquement les informations demandées. Les autres
                données du dossier restent privées.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Informations demandées</CardTitle>
              <CardDescription>
                Vérifiez les valeurs préremplies et corrigez-les si nécessaire.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              {context.data.fields.map((field) => (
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
              {!context.data.fields.length && (
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  Aucun champ à modifier.
                </p>
              )}
            </CardContent>
          </Card>

          {context.data.requested_documents.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Documents manquants</CardTitle>
                <CardDescription>
                  {context.data.requested_documents.join(", ")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Label
                  htmlFor="portal-files"
                  className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center hover:bg-muted/40"
                >
                  <FileUp className="size-8 text-primary" />
                  <span className="font-medium">
                    Sélectionner les documents
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {context.data.constraints.accepted_formats.join(", ")} ·{" "}
                    {context.data.constraints.max_file_size_mb} Mo maximum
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
                    {file.name} · {Math.ceil(file.size / 1024)} Ko
                  </p>
                ))}
              </CardContent>
            </Card>
          )}

          {submission.error && (
            <Alert variant="destructive">
              <AlertTitle>Envoi impossible</AlertTitle>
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
                Je confirme que ces informations sont exactes et j’autorise leur
                ajout au dossier indiqué.
              </label>
              <Button
                className="w-full"
                size="lg"
                disabled={!confirmed || submission.isPending}
                onClick={() => submission.mutate({ values, files, confirmed })}
              >
                <Send className="size-4" />
                {submission.isPending
                  ? "Contrôle et envoi…"
                  : "Confirmer et envoyer"}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </PublicShell>
  );
}

function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[radial-gradient(circle_at_20%_10%,rgba(59,130,246,.14),transparent_32%),linear-gradient(180deg,#f8fbff,#eef4fb)] px-4 py-8 sm:py-12">
      <header className="mx-auto mb-8 flex max-w-3xl items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-white shadow-lg">
            <MailPilotMark className="size-7" />
          </div>
          <div>
            <p className="font-bold">MailPilot</p>
            <p className="text-xs text-muted-foreground">
              Portail documentaire sécurisé
            </p>
          </div>
        </div>
        <span className="flex items-center gap-1 text-xs text-emerald-700">
          <ShieldCheck className="size-4" />
          Lien chiffré
        </span>
      </header>
      {children}
    </div>
  );
}
