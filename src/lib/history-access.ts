/**
 * Who may look back at old sales. The super administrator sees everything; every other account
 * sees one day at a time, today or yesterday. Older rows are only hidden, never deleted.
 */
import type { UserRole } from "../types";
import { addDaysTo } from "./dashboard";

export type HistoryDay = "today" | "yesterday";

export const HISTORY_DAY_LABELS: Record<HistoryDay, string> = { today: "Aujourd'hui", yesterday: "Hier" };

export function canSeeAllHistory(role: UserRole | undefined) {
  return role === "Super admin";
}

/** `day` null means no limit. */
export function rowsOfDay<Row>(rows: Row[], dayOf: (row: Row) => string | null, day: string | null): Row[] {
  return day === null ? rows : rows.filter((row) => dayOf(row) === day);
}

export function historyDayToDate(choice: HistoryDay, today: string) {
  return choice === "today" ? today : addDaysTo(today, -1);
}
