import type { ClientDocumentProfile, ClientDocumentProfileDraft, CompanyInfo, CompanyInfoKey } from "../types";

/** Official company name and numbers, printed on invoices, receipts and reports. Change them here only. */
export const COMPANY_NAME = "Ets Walikale to world";
export const COMPANY_RCCM = "CD/NKG/RCCM/26-A-04372";
export const COMPANY_ID_NAT = "01-G4701-N00001E";
export const COMPANY_IMPOT = "01-G4701-N66";
export const COMPANY_PHONE = "+243 812681339";
export const COMPANY_LEGAL_LINE = `RCCM : ${COMPANY_RCCM} | Id. Nat : ${COMPANY_ID_NAT}`;

/** What most clients see. */
export const DEFAULT_COMPANY_INFO: CompanyInfo = { rccm: COMPANY_RCCM, idNat: COMPANY_ID_NAT, impot: COMPANY_IMPOT, phone: COMPANY_PHONE };

export const COMPANY_INFO_LABELS: Record<CompanyInfoKey, string> = {
  rccm: "N° RCCM",
  idNat: "Id. Nat",
  impot: "N° Impot",
  phone: "Telephone",
};

export const COMPANY_INFO_KEYS: CompanyInfoKey[] = ["rccm", "idNat", "impot", "phone"];

/** Clients are recognised by their name: "  Ecole  MUBI " and "ecole mubi" are the same client. */
export function clientKey(name: string) {
  return String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Information printed for this client. In a profile: null = usual value, "" = hidden, other text = replaced.
 * A returned empty string means "do not print this line".
 */
export function companyInfoFor(clientName: string | null | undefined, profiles: ClientDocumentProfile[]): CompanyInfo {
  const key = clientKey(clientName ?? "");
  const profile = key ? profiles.find((entry) => entry.clientKey === key) : undefined;
  if (!profile) return { ...DEFAULT_COMPANY_INFO };
  const info = { ...DEFAULT_COMPANY_INFO };
  COMPANY_INFO_KEYS.forEach((field) => {
    const value = profile[field];
    if (value !== null && value !== undefined) info[field] = value;
  });
  return info;
}

/** "N° RCCM masque, Telephone remplace" (empty when nothing changes). */
export function describeCompanyInfoChanges(clientName: string | null | undefined, profiles: ClientDocumentProfile[]) {
  const info = companyInfoFor(clientName, profiles);
  return COMPANY_INFO_KEYS.filter((field) => info[field] !== DEFAULT_COMPANY_INFO[field])
    .map((field) => `${COMPANY_INFO_LABELS[field]} ${info[field] ? "remplace" : "masque"}`)
    .join(", ");
}

/** Checks a profile typed by the super admin. */
export function normalizeClientDocumentProfile(draft: ClientDocumentProfileDraft) {
  const clientName = String(draft.clientName ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!clientName) {
    throw new Error("Indiquez le nom du client.");
  }
  const values = {} as Record<CompanyInfoKey, string | null>;
  COMPANY_INFO_KEYS.forEach((field) => {
    const value = draft[field];
    if (value === null || value === undefined) {
      values[field] = null;
      return;
    }
    const text = String(value).replace(/\s+/g, " ").trim().slice(0, 60);
    values[field] = text;
  });
  if (COMPANY_INFO_KEYS.every((field) => values[field] === null)) {
    throw new Error("Rien n'est change pour ce client : choisissez au moins une information a masquer ou a remplacer.");
  }
  return { clientName, clientKey: clientKey(clientName), ...values };
}

function escapeHtml(value: string) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Lines of the company header, in this order: RCCM, Id. Nat, N° Impot, Telephone.
 * "bold" = "<strong>N° RCCM :</strong> value", "plain" = "RCCM : value". Hidden values print nothing.
 */
export function companyInfoHtml(
  info: CompanyInfo,
  options: { style: "bold" | "plain"; fields?: CompanyInfoKey[]; phoneLabel?: string } = { style: "bold" }
) {
  const labels: Record<CompanyInfoKey, string> =
    options.style === "bold"
      ? { rccm: "N° RCCM", idNat: "Id. Nat", impot: "N° Impôt", phone: options.phoneLabel ?? "Contact" }
      : { rccm: "RCCM", idNat: "Id. Nat", impot: "N° Impôt", phone: options.phoneLabel ?? "" };
  return (options.fields ?? COMPANY_INFO_KEYS)
    .filter((field) => info[field])
    .map((field) => {
      const label = labels[field];
      const value = escapeHtml(info[field]);
      if (options.style === "bold") return `<p><strong>${label} :</strong> ${value}</p>`;
      return `<p>${label ? `${label} : ` : ""}${value}</p>`;
    })
    .join("");
}

/** "RCCM : ... | Id. Nat : ..." with only what is shown for this client. */
export function companyLegalLine(info: CompanyInfo) {
  return [info.rccm ? `RCCM : ${escapeHtml(info.rccm)}` : "", info.idNat ? `Id. Nat : ${escapeHtml(info.idNat)}` : ""].filter(Boolean).join(" | ");
}
