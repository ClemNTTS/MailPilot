"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  Eye,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { useState } from "react";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
import {
  priorityLabel,
  reviewStatusLabel,
  validationLabel,
} from "@/lib/case-labels";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type Evidence = {
  id: string;
  title: string;
  explanation: string;
  result: string;
  confidence: number;
};
type Review = {
  id: string;
  case_id: string;
  case_reference: string;
  case_title: string;
  reason: string;
  priority: string;
  status: string;
  assigned_to?: string;
  assigned_name?: string;
  locked_by?: string;
  due_at?: string;
  decision?: string;
  comment?: string;
  evidence: Evidence[];
};
type User = { id: string; full_name: string; role: string; is_active: boolean };

export default function ReviewsPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("open");
  const [priority, setPriority] = useState("");
  const [dueDates, setDueDates] = useState<Record<string, string>>({});
  const [deciding, setDeciding] = useState<Review>();
  const [decision, setDecision] = useState<"approved" | "rejected">("approved");
  const [comment, setComment] = useState("");
  const [notifySender, setNotifySender] = useState(true);
  const [notifyRejection, setNotifyRejection] = useState(false);
  const [senderMessage, setSenderMessage] = useState("");
  const [message, setMessage] = useState<string>();
  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (priority) query.set("priority", priority);

  const reviews = useQuery({
    queryKey: ["reviews", status, priority],
    queryFn: () => apiList<Review>(`/api/v1/reviews?${query}`),
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => apiList<User>("/api/v1/users"),
    retry: false,
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["reviews"] }),
      queryClient.invalidateQueries({ queryKey: ["metrics"] }),
    ]);
  };
  const assign = useMutation({
    mutationFn: ({ reviewId, userId }: { reviewId: string; userId: string }) =>
      apiJson(`/api/v1/reviews/${reviewId}/assign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assigned_to: userId,
          due_at: dueDates[reviewId]
            ? new Date(`${dueDates[reviewId]}T17:00:00`).toISOString()
            : null,
        }),
      }),
    onSuccess: async () => {
      setMessage("Revue affectée et ajoutée à l’audit.");
      await refresh();
    },
  });
  const claim = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/reviews/${id}/claim`, { method: "POST" }),
    onSuccess: async () => {
      setMessage("Revue verrouillée pour votre session de travail.");
      setStatus("in_progress");
      await refresh();
    },
  });
  const resolve = useMutation({
    mutationFn: () =>
      apiJson(`/api/v1/reviews/${deciding?.id}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision,
          comment,
          notify_sender:
            decision === "approved" ? notifySender : notifyRejection,
          sender_message:
            decision === "rejected" && notifyRejection
              ? senderMessage.trim()
              : undefined,
        }),
      }),
    onSuccess: async () => {
      setMessage("Décision enregistrée et dossier mis à jour.");
      setDeciding(undefined);
      setComment("");
      setNotifyRejection(false);
      setSenderMessage("");
      await refresh();
    },
  });
  const error = reviews.error || assign.error || claim.error || resolve.error;
  const assignees =
    users.data?.filter(
      (user) =>
        user.is_active && ["admin", "operator", "reviewer"].includes(user.role),
    ) || [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Validation humaine"
        title="Dossiers à valider"
        description="MailPilot n’a pas voulu conclure seul sur ces dossiers. Pour chacun, vous prenez une seule décision : approuver ou rejeter le dossier entier. Tous ses contrôles sont sur sa fiche ; ils ne sont pas répétés dans Incidents."
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardContent className="grid gap-4 py-4 sm:grid-cols-2 lg:max-w-2xl">
          <div className="space-y-2">
            <Label>Statut</Label>
            <NativeSelect
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">Tous</option>
              <option value="open">À affecter</option>
              <option value="in_progress">En cours</option>
              <option value="resolved">Terminées</option>
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label>Priorité</Label>
            <NativeSelect
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            >
              <option value="">Toutes</option>
              <option value="high">Haute</option>
              <option value="normal">Normale</option>
              <option value="low">Basse</option>
            </NativeSelect>
          </div>
        </CardContent>
      </Card>
      {reviews.isPending ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-72 rounded-2xl" />
          ))}
        </div>
      ) : reviews.data?.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {reviews.data.map((item) => (
            <Card key={item.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 flex gap-2">
                      <Badge
                        variant={
                          item.priority === "high"
                            ? "destructive"
                            : item.priority === "low"
                              ? "secondary"
                              : "warning"
                        }
                      >
                        {priorityLabel(item.priority).label}
                      </Badge>
                      <Badge
                        variant={
                          item.status === "resolved" ? "success" : "outline"
                        }
                      >
                        {reviewStatusLabel(item.status).label}
                      </Badge>
                    </div>
                    <CardTitle className="text-lg">
                      <Link
                        className="text-primary hover:underline"
                        href={`/cases/${item.case_id}`}
                      >
                        {item.case_reference}
                      </Link>{" "}
                      — {item.case_title}
                    </CardTitle>
                    <CardDescription className="mt-2">
                      {item.reason}
                    </CardDescription>
                  </div>
                  <ShieldAlert className="size-6 text-warning" />
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {item.evidence.map((evidence) => (
                  <div
                    key={evidence.id}
                    className="rounded-xl border bg-muted/30 p-3"
                  >
                    <p className="font-medium">{evidence.title}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {evidence.explanation}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {validationLabel(evidence.result).label} · confiance{" "}
                      {Math.round(evidence.confidence * 100)}%
                    </p>
                  </div>
                ))}
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <UserCheck className="size-4" />
                  {item.assigned_name || "Non affectée"}
                  {item.due_at && (
                    <>
                      <Clock3 className="ml-2 size-4" />
                      {new Date(item.due_at).toLocaleDateString("fr-FR")}
                    </>
                  )}
                </div>
                {item.status !== "resolved" ? (
                  <div className="grid gap-2 border-t pt-4 sm:grid-cols-2">
                    <Input
                      aria-label={`Échéance ${item.case_reference}`}
                      type="date"
                      value={dueDates[item.id] || ""}
                      onChange={(event) =>
                        setDueDates({
                          ...dueDates,
                          [item.id]: event.target.value,
                        })
                      }
                    />
                    <NativeSelect
                      aria-label={`Affecter ${item.case_reference}`}
                      value={item.assigned_to || ""}
                      disabled={assign.isPending}
                      onChange={(event) =>
                        event.target.value &&
                        assign.mutate({
                          reviewId: item.id,
                          userId: event.target.value,
                        })
                      }
                    >
                      <option value="">Affecter à…</option>
                      {assignees.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.full_name} ({user.role})
                        </option>
                      ))}
                    </NativeSelect>
                    <Button
                      variant="outline"
                      disabled={
                        item.status === "in_progress" || claim.isPending
                      }
                      onClick={() => claim.mutate(item.id)}
                    >
                      <UserCheck />
                      Prendre en charge
                    </Button>
                    <Button
                      disabled={item.status !== "in_progress"}
                      onClick={() => {
                        setDeciding(item);
                        setDecision("approved");
                      }}
                    >
                      <CheckCircle2 />
                      Décider
                    </Button>
                  </div>
                ) : (
                  <Alert>
                    <AlertDescription>
                      <strong>{item.decision}</strong> — {item.comment}
                    </AlertDescription>
                  </Alert>
                )}
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/cases/${item.case_id}`}>
                    <Eye />
                    Voir le dossier et ses preuves
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="border-dashed">
          <CardContent className="py-14 text-center">
            <CheckCircle2 className="mx-auto size-9 text-success" />
            <p className="mt-3 font-medium">
              Aucune revue correspondant aux filtres
            </p>
            <p className="text-sm text-muted-foreground">La file est à jour.</p>
          </CardContent>
        </Card>
      )}
      <Dialog
        open={Boolean(deciding)}
        onOpenChange={(open) => !open && setDeciding(undefined)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Décision — {deciding?.case_reference}</DialogTitle>
            <DialogDescription>
              Le commentaire est obligatoire et restera visible dans l’audit.
            </DialogDescription>
          </DialogHeader>
          {resolve.error && (
            <Alert variant="destructive">
              <AlertDescription>{resolve.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label>Décision</Label>
            <NativeSelect
              value={decision}
              onChange={(event) =>
                setDecision(event.target.value as "approved" | "rejected")
              }
            >
              <option value="approved">Approuver</option>
              <option value="rejected">Rejeter</option>
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label>Justification</Label>
            <Textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Expliquez les contrôles effectués et votre décision."
            />
          </div>
          {decision === "approved" ? (
            <div className="flex items-center justify-between gap-4 rounded-xl border p-4">
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="notify-sender">Prévenir le correspondant</Label>
                <p className="text-xs text-muted-foreground">
                  MailPilot lui envoie le message « Dossier complet ».
                </p>
              </div>
              <Switch
                id="notify-sender"
                aria-label="Prévenir le correspondant"
                checked={notifySender}
                onCheckedChange={setNotifySender}
              />
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="notify-rejection">
                    Prévenir le correspondant
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Sans cela, aucun e-mail ne part : c’est à vous de le
                    prévenir.
                  </p>
                </div>
                <Switch
                  id="notify-rejection"
                  aria-label="Prévenir le correspondant du rejet"
                  checked={notifyRejection}
                  onCheckedChange={setNotifyRejection}
                />
              </div>
              {notifyRejection && (
                <div className="space-y-2">
                  <Label htmlFor="sender-message">
                    Message au correspondant
                  </Label>
                  <Textarea
                    id="sender-message"
                    value={senderMessage}
                    onChange={(event) => setSenderMessage(event.target.value)}
                    placeholder="Expliquez-lui pourquoi le dossier n’est pas accepté et ce qu’il peut faire."
                  />
                  <p className="text-xs text-muted-foreground">
                    Seul ce message lui est envoyé. La justification ci-dessus
                    reste interne.
                  </p>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={
                resolve.isPending ||
                comment.trim().length < 3 ||
                (decision === "rejected" &&
                  notifyRejection &&
                  senderMessage.trim().length < 3)
              }
              onClick={() => resolve.mutate()}
            >
              Enregistrer la décision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
