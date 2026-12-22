import type { DocumentCurrency } from "../types";

/**
 * Documents in dollars. The books stay in francs: an invoice in dollars only shows the sale's amounts
 * converted with the rate chosen when it was printed. A proforma in dollars holds its prices in dollars.
 */

export const DOCUMENT_CURRENCY_LABELS: Record<DocumentCurrency, string> = { CDF: "Francs (FC)", USD: "Dollars ($)" };
const RATE_STORAGE_KEY = "walikale-usd-rate";

/** Browser storage; absent in the main process of the PC app, which never asks for a rate. */
function storage() {
  return (globalThis as unknown as { localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } }).localStorage;
}

export function isDocumentCurrency(value: unknown): value is DocumentCurrency {
  return value === "CDF" || value === "USD";
}

export function currencySymbol(currency: DocumentCurrency) {
  return currency === "USD" ? "$" : "FC";
}

/** "1 500 FC" or "12,50 $". */
export function formatMoney(value: number, currency: DocumentCurrency) {
  const amount = Number.isFinite(value) ? value : 0;
  if (currency === "USD") {
    return `${amount.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
  }
  return `${amount.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FC`;
}

/** Francs for one dollar, as typed by the user. */
export function normalizeRate(value: unknown) {
  const rate = Math.round(Number(value) * 10000) / 10000;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error("Indiquez le taux du dollar : combien de francs pour 1 $.");
  }
  if (rate > 1_000_000) {
    throw new Error("Le taux du dollar semble faux. Verifiez-le.");
  }
  return rate;
}

export function fcToUsd(amountFc: number, rate: number) {
  return Math.round((Number(amountFc) / rate) * 100) / 100;
}

export function rateText(rate: number) {
  return `Taux : 1 $ = ${rate.toLocaleString("fr-FR", { maximumFractionDigits: 4 })} FC`;
}

/** Amount of a sale (in francs) as printed on its invoice. */
export function invoiceMoney(sale: { invoiceCurrency?: DocumentCurrency | null; invoiceRate?: number | null }) {
  const rate = sale.invoiceCurrency === "USD" && sale.invoiceRate && sale.invoiceRate > 0 ? sale.invoiceRate : null;
  return {
    rate,
    format: (amountFc: number, formatFrancs: (value: number) => string) => (rate ? formatMoney(fcToUsd(amountFc, rate), "USD") : formatFrancs(amountFc)),
  };
}

/** Last rate typed on this computer, offered next time. */
export function readSavedRate(): number | null {
  try {
    const value = Number(storage()?.getItem(RATE_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function saveRate(rate: number) {
  try {
    storage()?.setItem(RATE_STORAGE_KEY, String(rate));
  } catch {
    // Not saved: the rate will simply be asked again.
  }
}
