/**
 * The three situations a case can be in, as the dashboard counts them and the case list
 * filters them. Every status belongs to exactly one group; a status unknown here counts as
 * "waiting", so the three groups always add up to all the cases.
 */
export type CaseGroup = "to_review" | "waiting" | "finished";

export const caseGroups: Record<
  CaseGroup,
  { label: string; statuses: string[] }
> = {
  // Someone on the team has to decide or repair.
  to_review: {
    label: "À valider ou bloqués",
    statuses: ["human_review", "blocked", "failed"],
  },
  // Nothing to do yet: the correspondent has to answer, or MailPilot is still working.
  waiting: {
    label: "En attente ou en cours",
    statuses: ["incomplete", "warning_sent", "received", "processing"],
  },
  // Nothing left to do. Same list as FINISHED_STATUSES in backend/app/cases/router.py.
  finished: {
    label: "Terminés",
    statuses: ["complete", "completed", "ready", "approved", "rejected"],
  },
};

/** Value of the `status` filter (and URL parameter) that selects a whole group. */
export function groupFilter(group: CaseGroup): string {
  return caseGroups[group].statuses.join(",");
}

export function groupHref(group: CaseGroup): string {
  return `/cases?status=${groupFilter(group)}`;
}

function sum(byStatus: Record<string, number>, statuses: string[]): number {
  return statuses.reduce((total, status) => total + (byStatus[status] ?? 0), 0);
}

/** Cases per group. "waiting" takes whatever the two other groups do not hold. */
export function groupCounts(
  byStatus: Record<string, number>,
): Record<CaseGroup, number> {
  const total = Object.values(byStatus).reduce((all, count) => all + count, 0);
  const toReview = sum(byStatus, caseGroups.to_review.statuses);
  const finished = sum(byStatus, caseGroups.finished.statuses);
  return {
    to_review: toReview,
    waiting: total - toReview - finished,
    finished,
  };
}

/**
 * Whole percentages that add up to exactly 100 (largest remainder): three rounded shares
 * of 33.3 % would otherwise show 99 %.
 */
export function groupShares(
  counts: Record<CaseGroup, number>,
): Record<CaseGroup, number> {
  const groups = Object.keys(counts) as CaseGroup[];
  const total = groups.reduce((all, group) => all + counts[group], 0);
  const shares = { to_review: 0, waiting: 0, finished: 0 };
  if (!total) return shares;
  const exact = groups.map((group) => ({
    group,
    value: (100 * counts[group]) / total,
  }));
  for (const { group, value } of exact) shares[group] = Math.floor(value);
  let left = 100 - groups.reduce((all, group) => all + shares[group], 0);
  for (const { group } of [...exact].sort(
    (a, b) => (b.value % 1) - (a.value % 1),
  )) {
    if (left <= 0) break;
    shares[group] += 1;
    left -= 1;
  }
  return shares;
}

/** "1 dossier", "2 dossiers", "0 dossier": French keeps the singular below two. */
export function plural(count: number, one: string, many: string): string {
  return `${new Intl.NumberFormat("fr-FR").format(count)} ${count < 2 ? one : many}`;
}
