"use client";

import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";

import { apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { plural } from "@/lib/case-groups";

type AuditEvent = {
  id: string;
  created_at: string;
  event_type: string;
  entity_type?: string;
  user_id?: string | null;
  message: string;
};
type Member = { id: string; full_name: string };

/** What an event is about, in the words of the interface. Unknown kinds are not shown. */
const subjects: Record<string, string> = {
  case: "Dossier",
  case_type: "Type de dossier",
  field_definition: "Type de dossier",
  mailbox: "Boîte e-mail",
  email: "E-mail",
  attachment: "Pièce jointe",
  review: "Validation",
  operational_exception: "Incident",
  document_template: "Modèle de document",
  generated_document: "Document généré",
  procedure: "Procédure",
  user: "Utilisateur",
  organization: "Organisation",
  organization_settings: "Paramètres",
  saved_view: "Vue enregistrée",
  sandbox_run: "Essai en sandbox",
  public_portal_link: "Lien de dépôt",
  api_key: "Clé d’accès",
  extracted_value: "Valeur extraite",
  manual_correction: "Correction manuelle",
  integration_connector: "Connecteur sortant",
  integration_delivery: "Envoi d’un connecteur",
  integration_mapping: "Mapping d’intégration",
};

export default function AuditPage() {
  const can = useCan();
  const events = useQuery({
    queryKey: ["audit"],
    queryFn: () => apiList<AuditEvent>("/api/v1/audit"),
    refetchInterval: 30_000,
  });
  // Names for the "who": an event without a user was done by MailPilot itself.
  const members = useQuery({
    queryKey: ["users", "names"],
    queryFn: () => apiList<Member>("/api/v1/users?page_size=100"),
    // The directory belongs to who manages the accounts; others read « Un utilisateur ».
    enabled: can("users.manage"),
  });
  const names = new Map(
    (members.data ?? []).map((member) => [member.id, member.full_name]),
  );
  const author = (userId?: string | null) =>
    userId
      ? (names.get(userId) ?? "Un utilisateur")
      : "MailPilot (automatique)";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Traçabilité"
        title="Journal d’activité"
        description="Qui a fait quoi, et quand : les actions de votre équipe et les traitements automatiques de MailPilot, du plus récent au plus ancien."
      />
      {events.error && (
        <Alert variant="destructive">
          <AlertDescription>{events.error.message}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Dernières actions</CardTitle>
          <CardDescription>
            {plural(
              events.data?.length ?? 0,
              "action affichée",
              "actions affichées",
            )}
            , la plus récente en premier.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {events.isPending ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((item) => (
                <Skeleton key={item} className="h-16 rounded-xl" />
              ))}
            </div>
          ) : events.data?.length ? (
            <div className="relative before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-border">
              {events.data.map((item) => (
                <div key={item.id} className="relative flex gap-4 pb-5">
                  <div className="z-10 flex size-10 shrink-0 items-center justify-center rounded-full border bg-background text-primary">
                    <History />
                  </div>
                  <div className="min-w-0 flex-1 rounded-xl border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge
                        variant={item.user_id ? "secondary" : "outline"}
                        title={item.event_type}
                      >
                        {author(item.user_id)}
                      </Badge>
                      <time className="text-xs text-muted-foreground">
                        {new Date(item.created_at).toLocaleString("fr-FR")}
                      </time>
                    </div>
                    <p className="mt-2 text-sm">{item.message}</p>
                    {item.entity_type && subjects[item.entity_type] && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Concerne : {subjects[item.entity_type]}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Aucune action enregistrée pour le moment.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
