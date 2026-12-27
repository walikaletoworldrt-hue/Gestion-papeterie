/**
 * Cancelling a sale: the sale stays in the list with its reason, its articles go back in stock,
 * and it no longer counts in any total or debt.
 */
import type { UserRole } from "../types";
import { addDaysTo } from "./dashboard";
import { historyDaysAllowed } from "./history-access";

export const CANCEL_REASONS = ["Erreur de saisie", "Le client a rendu les articles", "Vente enregistrée deux fois"];

export function canCancelSales(role: UserRole | string | null | undefined) {
  return role === "Super admin" || role === "Administrateur";
}

/** Checks who cancels, the age of the sale and the reason. Returns the reason, cleaned. */
export function validateSaleCancellation(role: UserRole | undefined, soldOn: string, today: string, reason: string) {
  if (!canCancelSales(role)) {
    throw new Error("Seuls les administrateurs peuvent annuler une vente.");
  }
  const days = historyDaysAllowed(role);
  if (days !== null && soldOn < addDaysTo(today, 1 - days)) {
    throw new Error(`Cette vente a plus de ${days} jours : seul le super administrateur peut l'annuler.`);
  }
  const text = (reason ?? "").replace(/\s+/g, " ").trim();
  if (text.length < 3) {
    throw new Error("Ecrivez le motif de l'annulation.");
  }
  if (text.length > 200) {
    throw new Error("Le motif est trop long (200 lettres au maximum).");
  }
  return text;
}
