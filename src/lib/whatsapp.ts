/** Opens WhatsApp with a message ready to send. The person still has to press "send". */

/**
 * Digits of the number with its country code, as WhatsApp wants them. Numbers without a country
 * code are Congolese (+243). Null when the number cannot be right.
 */
export function normalizeWhatsappNumber(value: string): string | null {
  const text = value.trim();
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (!text.startsWith("+")) {
    if (digits.length === 10 && digits.startsWith("0")) digits = `243${digits.slice(1)}`;
    else if (digits.length === 9) digits = `243${digits}`;
  }
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

/** Without a number, WhatsApp asks which contact to send to. */
export function whatsappUrl(number: string | null, message: string) {
  return `https://wa.me/${number ?? ""}?text=${encodeURIComponent(message)}`;
}

export type ReportSummary = {
  company: string;
  period: string;
  sold: number;
  collected: number;
  expenses: number;
  balance: number;
  debts: number;
  overdueDebts: number;
  author: string;
};

export function buildReportMessage(report: ReportSummary) {
  // WhatsApp on some phones shows the special French spaces as squares.
  const money = (value: number) =>
    `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, " ")} FC`;
  return [
    `*${report.company}*`,
    `Rapport : ${report.period}`,
    "",
    `Ventes : ${money(report.sold)}`,
    `Argent encaissé : ${money(report.collected)}`,
    `Dépenses : ${money(report.expenses)}`,
    `*Reste (encaissé - dépenses) : ${money(report.balance)}*`,
    `Dettes des clients à ce jour : ${money(report.debts)}`,
    ...(report.overdueDebts > 0 ? [`Dont en retard : ${money(report.overdueDebts)}`] : []),
    "",
    `Envoyé par ${report.author}`,
  ].join("\n");
}
