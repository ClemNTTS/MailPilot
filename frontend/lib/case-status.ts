export type BadgeTone =
  "default" | "secondary" | "success" | "warning" | "destructive" | "outline";

export const statusLabels: Record<string, string> = {
  received: "Reçu",
  processing: "En traitement",
  incomplete: "Incomplet",
  complete: "Complet",
  human_review: "Revue humaine",
  blocked: "Bloqué",
  approved: "Approuvé",
  rejected: "Rejeté",
  completed: "Terminé",
  failed: "Échec",
  warning_sent: "Relance envoyée",
};

const statusTones: Record<string, BadgeTone> = {
  complete: "success",
  approved: "success",
  completed: "success",
  human_review: "warning",
  incomplete: "warning",
  warning_sent: "warning",
  blocked: "destructive",
  rejected: "destructive",
  failed: "destructive",
};

export function statusLabel(status: string): string {
  return statusLabels[status] ?? status;
}

export function statusTone(status: string): BadgeTone {
  return statusTones[status] ?? "secondary";
}

/** Statuses a case reaches without waiting on a person or on the sender. */
export const settledStatuses = ["complete", "approved", "completed"];
