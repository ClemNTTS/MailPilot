import type { Role } from "@/lib/navigation";

/** The two queues of the « À traiter » screen. */
export type WorkTab = "decisions" | "problems";

/** Shape of `GET /api/v1/work/summary`, already filtered for the current user. */
export type WorkSummary = {
  decisions: { open: number };
  problems: { open: number };
};

export const workTabLabels: Record<WorkTab, string> = {
  decisions: "Décisions à prendre",
  problems: "Problèmes à régler",
};

export const workSummaryKey = ["work-summary"] as const;

/** Roles allowed on the « À traiter » screen and on `GET /api/v1/work/summary`. */
export const workRoles: Role[] = ["admin", "operator", "reviewer"];

export function canSeeWork(role: Role | undefined): boolean {
  return role !== undefined && workRoles.includes(role);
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
 * `can_claim`); nothing is guessed from the role, so an operator never gets « Décider ».
 */
export function decisionActions(item: DecisionRights): {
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
      ? `La décision revient à ${item.assigned_name}.`
      : "La décision revient à un relecteur ou à un administrateur.",
  };
}

/** `POST /api/v1/reviews/{id}/assign` is open to administrators and operators only. */
export function canAssignDecisions(role: Role | undefined): boolean {
  return role === "admin" || role === "operator";
}

/**
 * Page where an administrator repairs the cause of a problem that has no case.
 * Nobody else gets a link: these pages are closed to them.
 */
export function problemRepairLink(
  problemType: string,
  role: Role | undefined,
): { href: string; label: string } | null {
  if (role !== "admin") return null;
  if (problemType === "sync_error")
    return { href: "/mailboxes", label: "Ouvrir les boîtes e-mail" };
  if (problemType === "credential_expiring")
    return { href: "/settings", label: "Ouvrir les paramètres" };
  return null;
}

/** Deciding on a case belongs to reviewers and administrators; an operator prepares it. */
export function canDecideCases(role: Role | undefined): boolean {
  return role === "admin" || role === "reviewer";
}

/** `PATCH /api/v1/reviews/{id}/priority` is open to administrators and operators. */
export const canPrioritiseDecisions = canAssignDecisions;

/**
 * « Rendre »: give a decision back without deciding. Offered to the person who took it in
 * charge (the server says so through `can_decide`), and to an administrator to free a
 * decision someone else is holding.
 */
export function canReleaseDecision(
  item: DecisionRights,
  role: Role | undefined,
): boolean {
  if (item.status !== "in_progress" || !canDecideCases(role)) return false;
  return item.can_decide === true || role === "admin";
}

const problemEvents: Record<string, string> = {
  exception_locked: "Pris en charge",
  exception_unlocked: "Rendu, plus personne ne s’en occupe",
  exception_assigned: "Confié à une personne",
  exception_bulk_assign: "Confié à une personne",
  exception_priority_changed: "Priorité changée",
  exception_bulk_priority: "Priorité changée",
  exception_commented: "Commentaire ajouté",
  exception_resolved: "Marqué comme réglé",
  exception_bulk_resolve: "Marqué comme réglé",
};

/** Plain wording of a history line; an unknown code keeps the server's sentence. */
export function problemEventLabel(eventType: string, fallback: string): string {
  return problemEvents[eventType] ?? fallback;
}

export type EvidenceLine = {
  label: string;
  value: string | number | boolean | null;
};

// Lines that only make sense to whoever configured the rules.
const hiddenEvidence = new Set(["Règle", "Type de champ"]);
const evidenceWording: Record<string, string> = {
  Confiance: "Certitude de la lecture",
  "Seuil de confiance élevée":
    "Certitude à partir de laquelle la lecture est jugée sûre",
  "Seuil de revue humaine":
    "Certitude en dessous de laquelle une personne doit vérifier",
  Erreur: "Détail de l’erreur",
  Tentatives: "Nombre d’essais",
};
// `format:iban`, `rib_holder_company_match`: internal names, not sentences.
const rawKey = /^(?=.*[a-z])[a-z0-9]+([_:][a-z0-9]+)+$/;

function evidenceText(value: EvidenceLine["value"]): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  return String(value).trim();
}

/** Evidence of a problem as label/value pairs anyone can read; internal names are left out. */
export function readableEvidence(
  lines: EvidenceLine[] | undefined,
): Array<{ label: string; value: string }> {
  return (lines ?? []).flatMap((line) => {
    const parts = String(line.label ?? "")
      .split(" · ")
      .map((part) => part.trim());
    const value = evidenceText(line.value);
    if (!value || rawKey.test(value)) return [];
    if (parts.some((part) => hiddenEvidence.has(part) || rawKey.test(part)))
      return [];
    return [
      {
        label: parts.map((part) => evidenceWording[part] ?? part).join(" · "),
        value,
      },
    ];
  });
}
