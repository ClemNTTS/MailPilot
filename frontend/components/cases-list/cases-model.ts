import { type CaseGroup } from "@/lib/case-groups";
import { type T as Translator } from "@/lib/i18n";

export type Case = {
  id: string;
  external_reference: string;
  title: string;
  sender_email: string;
  status: string;
  completeness_score: number;
  risk_level: string;
  received_at: string;
  retry_scheduled?: boolean;
};
export type Page<T> = {
  items: T[];
  page: number;
  page_size: number;
  total: number;
  /** Finished cases that match the filters and were left out of the work list. */
  finished_hidden?: number;
};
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
export type SavedView = {
  id: string;
  name: string;
  filters: Partial<Filters>;
  sort_by: string;
  sort_direction: string;
  is_shared: boolean;
  user_id?: string;
};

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
