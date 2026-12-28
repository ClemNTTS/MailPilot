import type { components } from "@/lib/api-schema";
import { type CaseGroup } from "@/lib/case-groups";
import { type T as Translator } from "@/lib/i18n";

export type Case = components["schemas"]["CaseRowOut"];
/** A page of cases; `finished_hidden` counts the finished ones left out of the work list. */
export type CasePage = components["schemas"]["CaseListOut"];
export type Filters = {
  q: string;
  status: string;
  risk_level: string;
  completeness_min: string;
  completeness_max: string;
  /** "" lists the cases still in progress; "all" adds the finished ones. */
  scope: string;
  sort_by: string;
  sort_direction: string;
};
export type SavedView = components["schemas"]["SavedViewOut"];

export const defaults: Filters = {
  q: "",
  status: "",
  risk_level: "",
  completeness_min: "",
  completeness_max: "",
  scope: "",
  sort_by: "updated_at",
  sort_direction: "desc",
};
export const filterKeys = [
  "q",
  "status",
  "risk_level",
  "completeness_min",
  "completeness_max",
] as const;
export const riskLevels = ["low", "medium", "high"] as const;
/** A risk level as the table shows it; an unknown one keeps its code. */
export function riskLevelLabel(t: Translator, risk: string): string {
  return (riskLevels as readonly string[]).includes(risk)
    ? t(`cases.list.riskLevel.${risk as (typeof riskLevels)[number]}`)
    : risk;
}
export const riskTone = (risk: string) =>
  risk === "high" ? "destructive" : risk === "medium" ? "warning" : "success";
export const ALL = "all";
export const groupOrder: CaseGroup[] = ["to_review", "waiting", "finished"];
export const PAGE_SIZE = 20;

export function filtersFromUrl(params: URLSearchParams): Filters {
  const next = { ...defaults };
  for (const key of Object.keys(defaults) as Array<keyof Filters>) {
    const value = params.get(key);
    if (value) next[key] = value;
  }
  return next;
}

/** The filters a saved view holds: the server keeps them as they were sent, unread. */
export function filtersFromView(saved: SavedView["filters"]): Partial<Filters> {
  const filters: Partial<Filters> = {};
  for (const key of Object.keys(defaults) as Array<keyof Filters>) {
    const value = saved[key];
    if (typeof value === "string") filters[key] = value;
  }
  return filters;
}

export function toQuery(
  filters: Filters,
  withDefaults: boolean,
): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    const isDefault = value === defaults[key as keyof Filters];
    if (value && (withDefaults || !isDefault)) query.set(key, value);
  }
  return query;
}
