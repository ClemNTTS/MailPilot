import type { BadgeTone } from "./case-status";

export type ExchangeEmail = {
  direction: string;
  received_at?: string | null;
  created_at?: string | null;
  send_status?: string | null;
};

export type ExchangeState = {
  key:
    | "send_failed"
    | "closed"
    | "awaiting_decision"
    | "nothing_requested"
    | "awaiting_reply"
    | "reply_still_incomplete"
    | "done"
    | "in_progress";
  tone: BadgeTone;
  /** Who has to act now. */
  turn: "Vous" | "Un relecteur" | "Le correspondant" | "MailPilot" | "Personne";
  title: string;
  detail: string;
  next?: string;
};

const DAY = 86_400_000;
const when = (email: ExchangeEmail) =>
  new Date(email.received_at ?? email.created_at ?? 0).getTime();

export function elapsed(since: number, now: number): string {
  const days = Math.floor((now - since) / DAY);
  if (days <= 0) return "aujourd’hui";
  if (days === 1) return "hier";
  return `il y a ${days} jours`;
}

/** Where the conversation with the sender stands, and whose move it is. */
export function exchangeState(input: {
  status: string;
  emails: ExchangeEmail[];
  missing: number;
  openReview: boolean;
  /** False for a reader who cannot approve or reject: the decision is someone else's. */
  canDecide?: boolean;
  now?: number;
}): ExchangeState {
  const now = input.now ?? Date.now();
  const emails = [...input.emails].sort((a, b) => when(a) - when(b));
  const last = emails.at(-1);
  const sent = emails.filter((item) => item.direction === "outbound");
  const lastSent = sent.at(-1);
  const pieces = `${input.missing} information${input.missing > 1 ? "s" : ""}`;

  if (lastSent && ["failed", "blocked"].includes(lastSent.send_status ?? ""))
    return {
      key: "send_failed",
      tone: "destructive",
      turn: "Vous",
      title: "Notre dernier message n’est pas parti",
      detail: "Le correspondant n’a rien reçu depuis cet envoi.",
      next: "Vérifiez la boîte d’envoi, puis renvoyez la demande.",
    };
  if (input.status === "rejected")
    return {
      key: "closed",
      tone: "secondary",
      turn: "Personne",
      title: "Échange clos : dossier rejeté",
      detail: "Aucune réponse n’est attendue.",
    };
  if (input.openReview || ["human_review", "blocked"].includes(input.status))
    return {
      key: "awaiting_decision",
      tone: "warning",
      turn: input.canDecide === false ? "Un relecteur" : "Vous",
      title:
        input.canDecide === false
          ? "En attente de la décision d’un relecteur"
          : "En attente de votre décision",
      detail: lastSent
        ? `Dernier message envoyé ${elapsed(when(lastSent), now)}. Rien d’autre ne partira avant la décision.`
        : "Aucun message n’a été envoyé au correspondant.",
      next:
        input.canDecide === false
          ? undefined
          : "Approuvez ou rejetez le dossier dans « À traiter ».",
    };
  if (input.missing > 0) {
    if (!lastSent)
      return {
        key: "nothing_requested",
        tone: "warning",
        turn: "Vous",
        title: `Il manque ${pieces} et rien n’a été demandé`,
        detail: "Le correspondant ne sait pas que son dossier est incomplet.",
        next: "Cliquez sur « Demander un complément ».",
      };
    if (last?.direction === "outbound")
      return {
        key: "awaiting_reply",
        tone: "warning",
        turn: "Le correspondant",
        title: "En attente d’une réponse du correspondant",
        detail: `Demande de ${pieces} envoyée ${elapsed(when(lastSent), now)}, sans réponse depuis.`,
        next:
          now - when(lastSent) >= 3 * DAY
            ? "Plus de trois jours sans réponse : relancez."
            : undefined,
      };
    return {
      key: "reply_still_incomplete",
      tone: "warning",
      turn: "Vous",
      title: `Réponse reçue, mais il manque encore ${pieces}`,
      detail: `Le correspondant a répondu ${elapsed(when(last ?? lastSent), now)}. Aucune nouvelle demande n’est partie depuis.`,
      next: "Vérifiez sa réponse, puis redemandez ce qui manque.",
    };
  }
  if (["complete", "approved", "completed"].includes(input.status))
    return {
      key: "done",
      tone: "success",
      turn: "Personne",
      title: "Échange terminé",
      detail: lastSent
        ? `Toutes les informations sont là. Dernier message envoyé ${elapsed(when(lastSent), now)}.`
        : "Toutes les informations sont là. Aucun message n’a été envoyé.",
    };
  return {
    key: "in_progress",
    tone: "secondary",
    turn: "MailPilot",
    title: "Analyse en cours",
    detail: "MailPilot lit le message et ses pièces jointes.",
  };
}
