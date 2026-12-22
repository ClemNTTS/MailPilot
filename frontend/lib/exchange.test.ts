import { describe, expect, it } from "vitest";

import { elapsed, exchangeState } from "./exchange";
import { enT, frT } from "./translators.fixtures";

const now = new Date("2026-12-20T12:00:00Z").getTime();
const inbound = (day: number) => ({
  direction: "inbound",
  received_at: `2026-12-${day}T09:00:00Z`,
});
const outbound = (day: number, send_status = "sent") => ({
  direction: "outbound",
  received_at: `2026-12-${day}T10:00:00Z`,
  send_status,
});
const state = (
  status: string,
  emails: object[],
  missing = 0,
  openReview = false,
) =>
  exchangeState(frT, {
    status,
    emails: emails as never,
    missing,
    openReview,
    now,
  });

describe("exchangeState", () => {
  it("waits for the sender after a request, and suggests a reminder after three days", () => {
    const recent = state("incomplete", [inbound(19), outbound(19)], 2);
    expect(recent.key).toBe("awaiting_reply");
    expect(recent.turn).toBe("Le correspondant");
    expect(recent.turnKey).toBe("sender");
    expect(recent.detail).toBe(
      "Demande de 2 informations envoyée hier, sans réponse depuis.",
    );
    expect(recent.next).toBeUndefined();
    expect(state("incomplete", [inbound(10), outbound(10)], 1).next).toContain(
      "relancez",
    );
  });

  it("says when a reply came in but nothing was asked again", () => {
    const result = state(
      "incomplete",
      [inbound(15), outbound(15), inbound(19)],
      1,
    );
    expect(result.key).toBe("reply_still_incomplete");
    expect(result.turn).toBe("Vous");
  });

  it("says when information is missing and nothing was ever requested", () => {
    const result = state("incomplete", [inbound(19)], 3);
    expect(result.key).toBe("nothing_requested");
    expect(result.title).toBe(
      "Il manque 3 informations et rien n’a été demandé",
    );
    expect(state("incomplete", [inbound(19)], 1).title).toBe(
      "Il manque 1 information et rien n’a été demandé",
    );
  });

  it("puts a pending human decision before the missing information", () => {
    const result = state("human_review", [inbound(19), outbound(19)], 2, true);
    expect(result.key).toBe("awaiting_decision");
  });

  it("reports a message that never left before anything else", () => {
    expect(
      state("incomplete", [inbound(19), outbound(19, "failed")], 1).key,
    ).toBe("send_failed");
  });

  it("closes the exchange on complete and rejected cases", () => {
    expect(state("complete", [inbound(19), outbound(19)]).key).toBe("done");
    expect(state("rejected", [inbound(19)], 2).key).toBe("closed");
    expect(state("processing", [inbound(20)]).key).toBe("in_progress");
  });
});

describe("exchangeState for someone who cannot decide", () => {
  it("names the reviewer instead of the reader", () => {
    const result = exchangeState(frT, {
      status: "human_review",
      emails: [],
      missing: 0,
      openReview: true,
      canDecide: false,
    });
    expect(result.turn).toBe("Un relecteur");
    expect(result.title).toBe("En attente de la décision d’un relecteur");
    expect(result.next).toBeUndefined();
  });
});

describe("elapsed", () => {
  const day = 86_400_000;

  it("says how long ago in French", () => {
    expect(elapsed(frT, now, now)).toBe("aujourd’hui");
    expect(elapsed(frT, now - day, now)).toBe("hier");
    expect(elapsed(frT, now - 4 * day, now)).toBe("il y a 4 jours");
  });

  it("says it in English", () => {
    expect(elapsed(enT, now, now)).toBe("today");
    expect(elapsed(enT, now - day, now)).toBe("yesterday");
    expect(elapsed(enT, now - 4 * day, now)).toBe("4 days ago");
  });
});

describe("exchangeState in English", () => {
  it("writes the whole state in English", () => {
    const result = exchangeState(enT, {
      status: "incomplete",
      emails: [inbound(10), outbound(10)] as never,
      missing: 1,
      openReview: false,
      now,
    });
    expect(result.turn).toBe("The sender");
    expect(result.title).toBe("Waiting for the sender’s reply");
    expect(result.detail).toBe(
      "Request for 1 piece of information sent 10 days ago, no reply since.",
    );
    expect(result.next).toBe(
      "More than three days without a reply: send a reminder.",
    );
  });
});
