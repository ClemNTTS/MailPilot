"use client";

import { useQuery } from "@tanstack/react-query";
import { MailX } from "lucide-react";

import { apiJson } from "@/app/api";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type IgnoredEmail = {
  id: string;
  mailbox_name: string;
  reason: string;
  subject: string;
  sender: string | null;
  received_at: string;
};

const reasons: Record<string, { label: string; help: string }> = {
  bounce: {
    label: "Message non remis",
    help: "Avis de non-distribution : une de nos réponses n’est pas arrivée.",
  },
  automatic_reply: {
    label: "Réponse automatique",
    help: "Message d’absence ou accusé de réception automatique.",
  },
  notification: {
    label: "Notification",
    help: "Envoi automatique sans pièce jointe (lettre d’information, alerte).",
  },
  own_message: {
    label: "Notre propre envoi",
    help: "Copie d’un message envoyé par MailPilot.",
  },
};

export function IgnoredEmailsCard() {
  const ignored = useQuery({
    queryKey: ["mailboxes", "ignored"],
    queryFn: () => apiJson<IgnoredEmail[]>("/api/v1/mailboxes/ignored"),
  });
  const items = ignored.data ?? [];
  return (
    <Card id="ecartes">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MailX className="size-4" />
          E-mails écartés
        </CardTitle>
        <CardDescription>
          Messages reçus pour lesquels aucun dossier n’a été ouvert, parce
          qu’ils ne viennent pas d’une personne. Vérifiez ici qu’aucune vraie
          demande n’a été mise de côté. Les 50 derniers sont affichés.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {ignored.isLoading
              ? "Chargement…"
              : "Aucun e-mail écarté pour le moment."}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reçu le</TableHead>
                <TableHead>Boîte</TableHead>
                <TableHead>Expéditeur et objet</TableHead>
                <TableHead>Motif</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const reason = reasons[item.reason];
                return (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-sm">
                      {new Date(item.received_at).toLocaleString("fr-FR", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </TableCell>
                    <TableCell className="text-sm">
                      {item.mailbox_name}
                    </TableCell>
                    <TableCell className="max-w-md">
                      <p className="truncate text-sm font-medium">
                        {item.subject || "(sans objet)"}
                      </p>
                      {item.sender && (
                        <p className="truncate text-xs text-muted-foreground">
                          {item.sender}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.reason === "bounce" ? "warning" : "secondary"
                        }
                        title={reason?.help}
                      >
                        {reason?.label || item.reason}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
