/**
 * Figures of the dashboard. One period drives every figure, so they can be compared with each other.
 * Days are YYYY-MM-DD strings on this computer's calendar.
 */
import type { CybercafeSale, ExpenseItem, Proforma, SaleRecord } from "../types";
import { toLocalDay } from "./sale-client";

export type DashboardPreset = "today" | "7d" | "30d" | "month" | "year" | "all" | "custom";

export const DASHBOARD_PRESET_LABELS: Record<DashboardPreset, string> = {
  today: "Aujourd'hui",
  "7d": "7 derniers jours",
  "30d": "30 derniers jours",
  month: "Mois en cours",
  year: "Année en cours",
  all: "Depuis le début",
  custom: "Dates au choix",
};

export type DayRange = { start: string; end: string };

/** Reads the dates of the lists: "25/12/2026", "25/12/2026 14:20" or "2026-12-25...". */
export function toDay(value: string): string | null {
  const text = String(value ?? "").trim();
  const french = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(text);
  if (french) return `${french[3]}-${french[2]}-${french[1]}`;
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function toDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  // Noon: a clock change never moves the day.
  return new Date(year, month - 1, date, 12);
}

export function addDaysTo(day: string, count: number) {
  const date = toDate(day);
  date.setDate(date.getDate() + count);
  return toLocalDay(date);
}

function daysBetween(start: string, end: string) {
  return Math.round((toDate(end).getTime() - toDate(start).getTime()) / 86_400_000);
}

/** Same day one or more months earlier; 31 March -> 28 February. */
function addMonthsTo(day: string, count: number) {
  const [year, month, date] = day.split("-").map(Number);
  const lastDay = new Date(year, month - 1 + count + 1, 0, 12).getDate();
  return toLocalDay(new Date(year, month - 1 + count, Math.min(date, lastDay), 12));
}

export function resolveRange(preset: DashboardPreset, today: string, options: { firstDay: string | null; customStart: string; customEnd: string }): DayRange {
  if (preset === "today") return { start: today, end: today };
  if (preset === "7d") return { start: addDaysTo(today, -6), end: today };
  if (preset === "30d") return { start: addDaysTo(today, -29), end: today };
  if (preset === "month") return { start: `${today.slice(0, 7)}-01`, end: today };
  if (preset === "year") return { start: `${today.slice(0, 4)}-01-01`, end: today };
  if (preset === "all") return { start: options.firstDay && options.firstDay < today ? options.firstDay : today, end: today };
  const start = toDay(options.customStart) ?? today;
  const end = toDay(options.customEnd) ?? today;
  return start <= end ? { start, end } : { start: end, end: start };
}

/** Period to compare with: same length, just before. For the month and the year, the same days one month or one year earlier. */
export function previousRange(preset: DashboardPreset, range: DayRange): DayRange | null {
  if (preset === "all") return null;
  if (preset === "month") return { start: addMonthsTo(range.start, -1), end: addMonthsTo(range.end, -1) };
  if (preset === "year") return { start: addMonthsTo(range.start, -12), end: addMonthsTo(range.end, -12) };
  const length = daysBetween(range.start, range.end) + 1;
  return { start: addDaysTo(range.start, -length), end: addDaysTo(range.start, -1) };
}

export type DashboardData = { sales: SaleRecord[]; cybercafeSales: CybercafeSale[]; expenses: ExpenseItem[] };

export type DashboardTotals = {
  salesAmount: number;
  salesCount: number;
  /** Part of salesAmount that comes from the cybercafe. */
  cybercafeAmount: number;
  expensesAmount: number;
  expensesCount: number;
  balance: number;
};

function roundAmount(value: number) {
  return Math.round(value * 100) / 100;
}

export function isDayInRange(day: string | null, range: DayRange): day is string {
  return day !== null && day >= range.start && day <= range.end;
}

export function saleDay(sale: SaleRecord) {
  return toDay(sale.soldOn) ?? toDay(sale.date);
}

export function computeTotals(data: DashboardData, range: DayRange): DashboardTotals {
  const sales = data.sales.filter((sale) => isDayInRange(saleDay(sale), range));
  const cybercafe = data.cybercafeSales.filter((sale) => isDayInRange(toDay(sale.date), range));
  const expenses = data.expenses.filter((expense) => isDayInRange(toDay(expense.date), range));
  const sum = (rows: Array<{ amount: number }>) => rows.reduce((total, row) => total + Number(row.amount), 0);
  const cybercafeAmount = roundAmount(sum(cybercafe));
  const salesAmount = roundAmount(sum(sales) + cybercafeAmount);
  const expensesAmount = roundAmount(sum(expenses));
  return {
    salesAmount,
    salesCount: sales.length + cybercafe.length,
    cybercafeAmount,
    expensesAmount,
    expensesCount: expenses.length,
    balance: roundAmount(salesAmount - expensesAmount),
  };
}

/** Change in % (rounded), or null when there is nothing to compare with. */
export function percentChange(current: number, previous: number) {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

export function firstActivityDay(data: DashboardData): string | null {
  return [...data.sales.map(saleDay), ...data.cybercafeSales.map((sale) => toDay(sale.date)), ...data.expenses.map((expense) => toDay(expense.date))].reduce<string | null>(
    (first, day) => (day && (!first || day < first) ? day : first),
    null
  );
}

export type SalesBar = { key: string; label: string; title: string; amount: number; count: number };
export type SalesGrouping = "jour" | "semaine" | "mois";

const formatDay = (day: string, options: Intl.DateTimeFormatOptions) => toDate(day).toLocaleDateString("fr-FR", options);

/** Sales bars over the period. Days without a sale are kept, at zero. */
export function buildSalesBars(data: DashboardData, range: DayRange): { grouping: SalesGrouping; bars: SalesBar[] } {
  const length = daysBetween(range.start, range.end) + 1;
  const grouping: SalesGrouping = length <= 31 ? "jour" : length <= 120 ? "semaine" : "mois";
  const startOf = (day: string) => {
    if (grouping === "jour") return day;
    if (grouping === "mois") return `${day.slice(0, 7)}-01`;
    return addDaysTo(day, -((toDate(day).getDay() + 6) % 7));
  };

  const bars = new Map<string, SalesBar>();
  for (let key = startOf(range.start); key <= range.end; key = grouping === "jour" ? addDaysTo(key, 1) : grouping === "semaine" ? addDaysTo(key, 7) : addMonthsTo(key, 1)) {
    const label = grouping === "mois" ? formatDay(key, { month: "short", year: "2-digit" }) : formatDay(key, { day: "numeric", month: "short" });
    const title =
      grouping === "jour"
        ? formatDay(key, { weekday: "long", day: "numeric", month: "long" })
        : grouping === "semaine"
          ? `Semaine du ${formatDay(key, { day: "numeric", month: "long" })}`
          : formatDay(key, { month: "long", year: "numeric" });
    bars.set(key, { key, label, title, amount: 0, count: 0 });
  }

  const add = (day: string | null, amount: number) => {
    if (!isDayInRange(day, range)) return;
    const bar = bars.get(startOf(day));
    if (!bar) return;
    bar.amount = roundAmount(bar.amount + Number(amount));
    bar.count += 1;
  };
  data.sales.forEach((sale) => add(saleDay(sale), sale.amount));
  data.cybercafeSales.forEach((sale) => add(toDay(sale.date), sale.amount));
  return { grouping, bars: [...bars.values()] };
}

/** Round top of the scale: 99 600 -> 100 000. */
export function niceMaximum(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((entry) => entry * power >= value) ?? 10;
  return step * power;
}

/** Products and services that brought in the most. */
export function topArticles(sales: SaleRecord[], range: DayRange, limit = 5) {
  const totals = new Map<string, number>();
  sales
    .filter((sale) => isDayInRange(saleDay(sale), range))
    .forEach((sale) => (sale.lines ?? []).forEach((line) => totals.set(line.name, (totals.get(line.name) ?? 0) + Number(line.amount))));
  return [...totals.entries()]
    .map(([name, amount]) => ({ name, amount: roundAmount(amount) }))
    .sort((left, right) => right.amount - left.amount || left.name.localeCompare(right.name, "fr"))
    .slice(0, limit);
}

/** Most recent first by day: ids follow the order of arrival, which mixes the PCs after a sync. */
export function latestSales(sales: SaleRecord[], limit = 5) {
  return [...sales].sort((left, right) => (saleDay(right) ?? "").localeCompare(saleDay(left) ?? "") || right.id - left.id).slice(0, limit);
}

/** Proformas whose prices end today or within the next days. */
export function expiringProformas(proformas: Proforma[], today: string, days = 3) {
  const limit = addDaysTo(today, days);
  return proformas.filter((proforma) => proforma.validUntil !== null && proforma.validUntil >= today && proforma.validUntil <= limit);
}
