import { describe, expect, it } from "vitest";

import {
  caseGroups,
  groupCounts,
  groupFilter,
  groupHref,
  groupShares,
  plural,
} from "./case-groups";
import { statusLabels } from "./case-status";

describe("case groups", () => {
  it("puts every known status in exactly one group", () => {
    const grouped = Object.values(caseGroups).flatMap(
      (group) => group.statuses,
    );
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const status of Object.keys(statusLabels)) {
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
      "/cases?status=complete,completed,ready,approved,rejected",
    );
  });
});

describe("plural", () => {
  it("keeps the singular for zero and one", () => {
    expect(plural(0, "boîte", "boîtes")).toBe("0 boîte");
    expect(plural(1, "boîte", "boîtes")).toBe("1 boîte");
    expect(plural(2, "boîte", "boîtes")).toBe("2 boîtes");
  });
});
