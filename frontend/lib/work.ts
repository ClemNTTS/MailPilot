import type { components } from "@/lib/api-schema";
import type { T } from "@/lib/i18n";
import type { Can } from "@/lib/permissions";

/** The two queues of the « À traiter » screen. */
export type WorkTab = "decisions" | "problems";

/** Shape of `GET /api/v1/work/summary`, already filtered for the current user. */
export type WorkSummary = components["schemas"]["WorkSummary"];

/** The tabs, in the order the screen shows them. */
export const workTabs = ["decisions", "problems"] as const;

export function workTabLabel(t: T, tab: WorkTab): string {
  return t(`work.tabs.${tab}`);
}

export const workSummaryKey = ["work-summary"] as const;

/** Opens the « À traiter » screen, its counter, and the lists behind it. */
export function canSeeWork(can: Can): boolean {
  return can("work.view");
}

export function parseWorkTab(value: string | null | undefined): WorkTab | null {
  return value === "decisions" || value === "problems" ? value : null;
}

/**
 * Tab to show: the one asked for in the URL, otherwise decisions — unless there is nothing
 * to decide while a problem is waiting.
 */
export function chooseWorkTab(
  requested: string | null | undefined,
  summary?: WorkSummary,
): WorkTab {
  const asked = parseWorkTab(requested);
  if (asked) return asked;
  const decisions = summary?.decisions?.open ?? 0;
  const problems = summary?.problems?.open ?? 0;
  return decisions === 0 && problems > 0 ? "problems" : "decisions";
}

/** Total shown on the sidebar entry. */
export function workTotal(summary?: WorkSummary): number {
  return (summary?.decisions?.open ?? 0) + (summary?.problems?.open ?? 0);
}

type QueryValue = string | string[] | undefined;

/** `/work?tab=…`, keeping every other query parameter of the page being left. */
export function workHref(
  tab: WorkTab,
  params?: Record<string, QueryValue> | URLSearchParams,
): string {
  const query = new URLSearchParams();
  query.set("tab", tab);
  const entries: Array<[string, QueryValue]> =
    params instanceof URLSearchParams
      ? Array.from(params.entries())
      : Object.entries(params ?? {});
  for (const [key, value] of entries) {
    if (key === "tab" || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value])
      query.append(key, item);
  }
  return `/work?${query}`;
}

export type DecisionRights = {
  status: string;
  can_decide?: boolean;
  can_claim?: boolean;
  assigned_name?: string | null;
};

/**
 * What the current user may do on a decision. The server says it (`can_decide`,
 * `can_claim`); nothing is guessed here, so an operator never gets « Décider ».
 */
export function decisionActions(
  t: T,
  item: DecisionRights,
): {
  decide: boolean;
  claim: boolean;
  /** One short line saying who decides, when the user can do neither. */
  hint?: string;
} {
  if (item.status === "resolved") return { decide: false, claim: false };
  const decide = item.can_decide === true;
  const claim = item.can_claim === true;
  if (decide || claim) return { decide, claim };
  return {
    decide,
    claim,
    hint: item.assigned_name
      ? t("work.decisionHint.assigned", { name: item.assigned_name })
      : t("work.decisionHint.authorised"),
  };
}

/** `POST /api/v1/reviews/{id}/assign`: handing a decision to someone. */
export function canAssignDecisions(can: Can): boolean {
  return can("decisions.assign");
}

/**
 * Page where the cause of a problem that has no case gets repaired. The link is only
 * given to someone the page is open to.
 */
export function problemRepairLink(
  t: T,
  problemType: string,
  can: Can,
): { href: string; label: string } | null {
  if (problemType === "sync_error" && can("mailboxes.manage"))
    return { href: "/mailboxes", label: t("work.repair.mailboxes") };
  if (problemType === "credential_expiring" && can("settings.manage"))
    return { href: "/settings", label: t("work.repair.settings") };
  return null;
}

/** Taking a decision in charge, approving, rejecting, giving it back. */
export function canDecideCases(can: Can): boolean {
  return can("decisions.decide");
}

/** `PATCH /api/v1/reviews/{id}/priority` goes with assigning. */
export const canPrioritiseDecisions = canAssignDecisions;

/** Acting on a decision someone else holds. */
export function canOverrideDecisions(can: Can): boolean {
  return can("decisions.override") && can("decisions.decide");
}

/** Every action on a problem: take it, comment, assign, prioritise, mark as fixed. */
export function canHandleIncidents(can: Can): boolean {
  return can("incidents.handle");
}

/**
 * « Rendre »: give a decision back without deciding. Offered to the person who took it in
 * charge (the server says so through `can_decide`), and to whoever may free a decision
 * someone else is holding.
 */
export function canReleaseDecision(item: DecisionRights, can: Can): boolean {
  if (item.status !== "in_progress" || !canDecideCases(can)) return false;
  return item.can_decide === true || canOverrideDecisions(can);
}

// History codes of the server → their text in `work.problemEvent`.
const problemEvents = {
  exception_locked: "locked",
  exception_unlocked: "unlocked",
  exception_assigned: "assigned",
  exception_bulk_assign: "assigned",
  exception_priority_changed: "priorityChanged",
  exception_bulk_priority: "priorityChanged",
  exception_commented: "commented",
  exception_resolved: "resolved",
  exception_bulk_resolve: "resolved",
} as const;

/** Plain wording of a history line; an unknown code keeps the server's sentence. */
export function problemEventLabel(
  t: T,
  eventType: string,
  fallback: string,
): string {
  return Object.hasOwn(problemEvents, eventType)
    ? t(
        `work.problemEvent.${problemEvents[eventType as keyof typeof problemEvents]}`,
      )
    : fallback;
}

export type EvidenceLine = {
  label: string;
  value: string | number | boolean | null;
};

// The server writes the evidence labels in French: they are matched as it sends them.
// Lines that only make sense to whoever configured the rules.
const hiddenEvidence = new Set(["Règle", "Type de champ"]);
// Server label → its plainer text in `work.evidence`.
const evidenceWording = {
  Confiance: "confidence",
  "Seuil de confiance élevée": "highThreshold",
  "Seuil de revue humaine": "reviewThreshold",
  Erreur: "error",
  Tentatives: "attempts",
} as const;
// `format:iban`, `rib_holder_company_match`: internal names, not sentences.
const rawKey = /^(?=.*[a-z])[a-z0-9]+([_:][a-z0-9]+)+$/;

function evidenceText(t: T, value: EvidenceLine["value"]): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean")
    return value ? t("work.evidence.yes") : t("work.evidence.no");
  return String(value).trim();
}

/** Evidence of a problem as label/value pairs anyone can read; internal names are left out. */
export function readableEvidence(
  t: T,
  lines: EvidenceLine[] | undefined,
): Array<{ label: string; value: string }> {
  return (lines ?? []).flatMap((line) => {
    const parts = String(line.label ?? "")
      .split(" · ")
      .map((part) => part.trim());
    const value = evidenceText(t, line.value);
    if (!value || rawKey.test(value)) return [];
    if (parts.some((part) => hiddenEvidence.has(part) || rawKey.test(part)))
      return [];
    return [
      {
        label: parts
          .map((part) =>
            Object.hasOwn(evidenceWording, part)
              ? t(
                  `work.evidence.${evidenceWording[part as keyof typeof evidenceWording]}`,
                )
              : part,
          )
          .join(" · "),
        value,
      },
    ];
  });
}
