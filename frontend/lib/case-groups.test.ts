import { describe, expect, it } from "vitest";

import {
  caseGroups,
  groupCounts,
  groupFilter,
  groupHref,
  groupLabel,
  groupShares,
} from "./case-groups";
import { statusKeys, statusLabel } from "./case-status";
import { enT, frT } from "./translators.fixtures";

describe("case groups", () => {
  it("puts every known status in exactly one group", () => {
    const grouped = Object.values(caseGroups).flatMap(
      (group) => group.statuses,
    );
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const status of statusKeys) {
      expect(grouped).toContain(status);
    }
  });

  it("accounts for every case, unknown statuses included", () => {
    const byStatus = {
      human_review: 2,
      complete: 2,
      incomplete: 1,
      rejected: 1,
      something_new: 3,
    };
    const counts = groupCounts(byStatus);
    expect(counts).toEqual({ to_review: 2, waiting: 4, finished: 3 });
    expect(counts.to_review + counts.waiting + counts.finished).toBe(9);
  });

  it("matches the demo: 40 % to review, 20 % waiting, 40 % finished", () => {
    const counts = groupCounts({ human_review: 2, complete: 2, incomplete: 1 });
    expect(groupShares(counts)).toEqual({
      to_review: 40,
      waiting: 20,
      finished: 40,
    });
  });

  it("always shows shares that add up to 100", () => {
    const shares = groupShares({ to_review: 1, waiting: 1, finished: 1 });
    expect(shares.to_review + shares.waiting + shares.finished).toBe(100);
    expect(groupShares({ to_review: 0, waiting: 0, finished: 0 })).toEqual({
      to_review: 0,
      waiting: 0,
      finished: 0,
    });
  });

  it("links a group to the case list filtered on its statuses", () => {
    expect(groupFilter("to_review")).toBe("human_review,blocked,failed");
    expect(groupHref("finished")).toBe(
      "/cases?status=complete,completed,ready,approved,rejected,off_topic",
    );
  });
});

describe("group and status names", () => {
  it("names the groups and statuses in French", () => {
    expect(groupLabel(frT, "to_review")).toBe("À valider ou bloqués");
    expect(groupLabel(frT, "waiting")).toBe("En attente ou en cours");
    expect(groupLabel(frT, "finished")).toBe("Terminés");
    expect(statusLabel(frT, "human_review")).toBe("À valider");
    expect(statusLabel(frT, "warning_sent")).toBe("Relance envoyée");
  });

  it("names them in English", () => {
    expect(groupLabel(enT, "to_review")).toBe("To review or blocked");
    expect(statusLabel(enT, "human_review")).toBe("To review");
  });

  it("keeps the code of a status it does not know", () => {
    expect(statusLabel(frT, "something_new")).toBe("something_new");
  });
});

describe("counted sentences", () => {
  it("keep the French singular for zero and one", () => {
    const count = (value: number) =>
      frT("counts.mailboxes.messages", { count: value });
    expect(count(0)).toBe("0 message");
    expect(count(1)).toBe("1 message");
    expect(count(2)).toBe("2 messages");
    expect(frT("counts.cases.finishedHidden", { count: 1 })).toBe(
      "1 dossier terminé n’est pas affiché.",
    );
    expect(frT("counts.cases.finishedHidden", { count: 3 })).toBe(
      "3 dossiers terminés ne sont pas affichés.",
    );
    expect(frT("counts.mailboxes.connected", { connected: 1, total: 2 })).toBe(
      "connectée sur 2 boîtes à relever.",
    );
    expect(frT("counts.mailboxes.sendOnly", { count: 2 })).toBe(
      "2 boîtes servent uniquement aux envois : MailPilot n’y relève aucun message.",
    );
    expect(frT("counts.audit.shown", { count: 0 })).toBe(
      "0 action affichée, la plus récente en premier.",
    );
    expect(frT("counts.cases.openMatching", { count: 2 })).toBe(
      "2 dossiers en cours correspondant aux critères.",
    );
    expect(frT("counts.cases.total", { count: 1 })).toBe("1 dossier au total.");
  });

  it("use the English plural, zero included", () => {
    expect(enT("counts.mailboxes.messages", { count: 0 })).toBe("0 messages");
    expect(enT("counts.cases.total", { count: 1 })).toBe("1 case in total.");
    expect(enT("counts.cases.open", { count: 1200 })).toBe("1,200 open cases.");
  });
});
