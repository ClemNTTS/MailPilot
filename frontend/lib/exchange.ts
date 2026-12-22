import type { BadgeTone } from "./case-status";
import type { T } from "./i18n";

export type ExchangeEmail = {
  direction: string;
  received_at?: string | null;
  created_at?: string | null;
  send_status?: string | null;
};

export type ExchangeTurn =
  "you" | "reviewer" | "sender" | "mailpilot" | "nobody";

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
  turnKey: ExchangeTurn;
  /** The same, in the language of the screens: « Vous », « Le correspondant »… */
  turn: string;
  title: string;
  detail: string;
  next?: string;
};

const DAY = 86_400_000;
const when = (email: ExchangeEmail) =>
  new Date(email.received_at ?? email.created_at ?? 0).getTime();

/** "aujourd’hui", "hier", "il y a 4 jours": made to sit inside a sentence. */
export function elapsed(t: T, since: number, now: number): string {
  const days = Math.floor((now - since) / DAY);
  if (days <= 0) return t("exchange.elapsed.today");
  if (days === 1) return t("exchange.elapsed.yesterday");
  return t("exchange.elapsed.daysAgo", { days });
}

/** Where the conversation with the sender stands, and whose move it is. */
export function exchangeState(
  t: T,
  input: {
    status: string;
    emails: ExchangeEmail[];
    missing: number;
    openReview: boolean;
    /** False for a reader who cannot approve or reject: the decision is someone else's. */
    canDecide?: boolean;
    now?: number;
  },
): ExchangeState {
  const now = input.now ?? Date.now();
  const emails = [...input.emails].sort((a, b) => when(a) - when(b));
  const last = emails.at(-1);
  const sent = emails.filter((item) => item.direction === "outbound");
  const lastSent = sent.at(-1);
  const count = input.missing;
  const turn = (turnKey: ExchangeTurn) => ({
    turnKey,
    turn: t(`exchange.turn.${turnKey}`),
  });

  if (lastSent && ["failed", "blocked"].includes(lastSent.send_status ?? ""))
    return {
      key: "send_failed",
      tone: "destructive",
      ...turn("you"),
      title: t("exchange.sendFailed.title"),
      detail: t("exchange.sendFailed.detail"),
      next: t("exchange.sendFailed.next"),
    };
  if (input.status === "rejected")
    return {
      key: "closed",
      tone: "secondary",
      ...turn("nobody"),
      title: t("exchange.closed.title"),
      detail: t("exchange.closed.detail"),
    };
  if (input.openReview || ["human_review", "blocked"].includes(input.status))
    return {
      key: "awaiting_decision",
      tone: "warning",
      ...turn(input.canDecide === false ? "reviewer" : "you"),
      title:
        input.canDecide === false
          ? t("exchange.awaitingDecision.titleReviewer")
          : t("exchange.awaitingDecision.title"),
      detail: lastSent
        ? t("exchange.awaitingDecision.detailSent", {
            when: elapsed(t, when(lastSent), now),
          })
        : t("exchange.awaitingDecision.detailNothingSent"),
      next:
        input.canDecide === false
          ? undefined
          : t("exchange.awaitingDecision.next"),
    };
  if (input.missing > 0) {
    if (!lastSent)
      return {
        key: "nothing_requested",
        tone: "warning",
        ...turn("you"),
        title: t("exchange.nothingRequested.title", { count }),
        detail: t("exchange.nothingRequested.detail"),
        next: t("exchange.nothingRequested.next"),
      };
    if (last?.direction === "outbound")
      return {
        key: "awaiting_reply",
        tone: "warning",
        ...turn("sender"),
        title: t("exchange.awaitingReply.title"),
        detail: t("exchange.awaitingReply.detail", {
          count,
          when: elapsed(t, when(lastSent), now),
        }),
        next:
          now - when(lastSent) >= 3 * DAY
            ? t("exchange.awaitingReply.next")
            : undefined,
      };
    return {
      key: "reply_still_incomplete",
      tone: "warning",
      ...turn("you"),
      title: t("exchange.replyStillIncomplete.title", { count }),
      detail: t("exchange.replyStillIncomplete.detail", {
        when: elapsed(t, when(last ?? lastSent), now),
      }),
      next: t("exchange.replyStillIncomplete.next"),
    };
  }
  if (["complete", "approved", "completed"].includes(input.status))
    return {
      key: "done",
      tone: "success",
      ...turn("nobody"),
      title: t("exchange.done.title"),
      detail: lastSent
        ? t("exchange.done.detailSent", {
            when: elapsed(t, when(lastSent), now),
          })
        : t("exchange.done.detailNothingSent"),
    };
  return {
    key: "in_progress",
    tone: "secondary",
    ...turn("mailpilot"),
    title: t("exchange.inProgress.title"),
    detail: t("exchange.inProgress.detail"),
  };
}
