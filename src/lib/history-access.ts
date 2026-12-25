/**
 * Who may look back at old sales. The super administrator sees everything; the others see one day
 * at a time, within the last days allowed to their role. Older rows are only hidden, never deleted.
 */
import type { UserRole } from "../types";
import { addDaysTo } from "./dashboard";

/** Days that can be chosen, today included. Null means no limit. */
export function historyDaysAllowed(role: UserRole | undefined): number | null {
  if (role === "Super admin") return null;
  return role === "Administrateur" ? 7 : 2;
}

/** `day` null means no limit. */
export function rowsOfDay<Row>(rows: Row[], dayOf: (row: Row) => string | null, day: string | null): Row[] {
  return day === null ? rows : rows.filter((row) => dayOf(row) === day);
}

export function dayBefore(today: string, daysAgo: number) {
  return addDaysTo(today, -daysAgo);
}

/** "Aujourd'hui", "Hier", then "mercredi 23/12". */
export function historyDayLabel(today: string, daysAgo: number) {
  if (daysAgo === 0) return "Aujourd'hui";
  if (daysAgo === 1) return "Hier";
  const [year, month, date] = dayBefore(today, daysAgo).split("-").map(Number);
  return new Date(year, month - 1, date, 12).toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit" });
}
