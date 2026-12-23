import type { T } from "@/lib/i18n";

/** Priorities of a decision or a problem, the most pressing first. */
export const workPriorities = ["urgent", "high", "normal", "low"] as const;
export type WorkPriority = (typeof workPriorities)[number];

export function isWorkPriority(value: string): value is WorkPriority {
  return (workPriorities as readonly string[]).includes(value);
}

/** « Haute », « Basse »… An unknown value is shown as the server sent it. */
export function workPriorityName(t: T, value: string): string {
  return isWorkPriority(value) ? t(`workQueue.priority.${value}`) : value;
}

/** The choice of a priority menu: « Priorité : haute ». */
export function workPriorityChoice(t: T, value: WorkPriority): string {
  return t(`workQueue.priorityIs.${value}`);
}
