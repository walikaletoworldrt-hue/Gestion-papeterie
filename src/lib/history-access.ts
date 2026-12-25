/**
 * Who may look back at old sales. The super administrator sees everything; employees see one day,
 * today or yesterday; administrators see one of the last 7 days, or their total.
 * Older rows are only hidden, never deleted.
 */
import type { UserRole } from "../types";
import { addDaysTo, isDayInRange, type DayRange } from "./dashboard";

const WEEK_DAYS = 7;

/** A day (0 is today, 1 is yesterday...) or the last 7 days together. */
export type HistoryPick = number | "week";

/** Days that can be seen, today included. Null means no limit. */
export function historyDaysAllowed(role: UserRole | undefined): number | null {
  if (role === "Super admin") return null;
  return role === "Administrateur" ? WEEK_DAYS : 2;
}

export function historyPicks(daysAllowed: number): HistoryPick[] {
  const days = Array.from({ length: daysAllowed }, (_, index) => index);
  return daysAllowed >= WEEK_DAYS ? [...days, "week"] : days;
}

export function historyRange(today: string, pick: HistoryPick): DayRange {
  if (pick === "week") return { start: addDaysTo(today, 1 - WEEK_DAYS), end: today };
  const day = addDaysTo(today, -pick);
  return { start: day, end: day };
}

/** `range` null means no limit. */
export function rowsInRange<Row>(rows: Row[], dayOf: (row: Row) => string | null, range: DayRange | null): Row[] {
  return range === null ? rows : rows.filter((row) => isDayInRange(dayOf(row), range));
}

/** "Aujourd'hui", "Hier", "mercredi 23/12" or "Les 7 derniers jours". */
export function historyLabel(today: string, pick: HistoryPick) {
  if (pick === "week") return `Les ${WEEK_DAYS} derniers jours`;
  if (pick === 0) return "Aujourd'hui";
  if (pick === 1) return "Hier";
  const [year, month, date] = addDaysTo(today, -pick).split("-").map(Number);
  return new Date(year, month - 1, date, 12).toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit" });
}

export function formatDay(day: string) {
  return day.split("-").reverse().join("/");
}

/** "Aujourd'hui (25/12/2026)", "Le 20/12/2026" or "Du 19/12/2026 au 25/12/2026". */
export function rangeLabel(today: string, { start, end }: DayRange) {
  if (start !== end) return `Du ${formatDay(start)} au ${formatDay(end)}`;
  if (start === today) return `Aujourd'hui (${formatDay(start)})`;
  if (start === addDaysTo(today, -1)) return `Hier (${formatDay(start)})`;
  return `Le ${formatDay(start)}`;
}
