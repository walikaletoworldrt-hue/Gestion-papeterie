/**
 * Proforma invoices: a price offer for a client. Never linked to the sales, the stock or the debts.
 * Shared by the desktop (SQLite) and the web (Supabase) so both follow the same rules.
 */
import type { CompanyInfo, DocumentCurrency, DocumentMarks, Product, Proforma, ProformaDraft, ProformaItem, Service } from "../types";
import { COMPANY_NAME, companyInfoHtml, DEFAULT_COMPANY_INFO } from "./company";
import { DOCUMENT_MARKS_CSS, documentMarksHtml } from "./document-marks";
import { describePack, hasPack } from "./packaging";
import { fcToUsd, formatMoney, normalizeRate } from "./currency";
import { formatOrderDate } from "./purchase-orders";

export const PROFORMA_VALIDITY_DAYS = 15;

/** Units offered when typing a proforma line. Any other word can be typed. */
export const PROFORMA_UNITS = ["Piece", "Boite", "Lot", "Rame", "Paquet", "Carton", "Douzaine", "Kit", "Rouleau", "Flacon", "Sachet", "Kg", "Litre", "Metre", "Service"];

/** Special prices, articles outside the catalogue and deletion. Everyone who sells can make a proforma. */
export function canPriceAndDeleteProformas(role: string | null | undefined) {
  return role === "Super admin" || role === "Administrateur";
}

export type NormalizedProforma = {
  id?: number;
  clientName: string;
  clientPhone: string;
  validUntil: string;
  note: string;
  currency: DocumentCurrency;
  exchangeRate: number | null;
  items: Array<Omit<ProformaItem, "id">>;
};

type Catalogue = {
  products: Array<Pick<Product, "id" | "name" | "unit" | "sellingPrice" | "packLabel" | "packSize" | "packPrice">>;
  services: Array<Pick<Service, "id" | "name" | "unitPrice">>;
};

function clean(value: unknown, maxLength: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function roundAmount(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * Checks a proforma typed by the user. The other profiles use the catalogue prices, or the prices
 * already agreed on this proforma by an administrator.
 */
export function normalizeProformaDraft(
  draft: ProformaDraft,
  catalogue: Catalogue,
  options: { canSetPrices: boolean; previousItems: ProformaItem[]; previousCurrency?: DocumentCurrency; previousRate?: number | null }
): NormalizedProforma {
  const clientName = clean(draft.clientName, 120);
  if (!clientName) {
    throw new Error("Indiquez le nom du client.");
  }
  const validUntil = String(draft.validUntil ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil))) {
    throw new Error("Indiquez jusqu'a quelle date les prix sont valables.");
  }

  const currency: DocumentCurrency = draft.currency === "USD" ? "USD" : "CDF";
  const exchangeRate = currency === "USD" ? normalizeRate(draft.exchangeRate) : null;
  // Prices agreed by an administrator only hold in the same currency and at the same rate.
  const sameMoney = currency === (options.previousCurrency ?? "CDF") && exchangeRate === (options.previousRate ?? null);
  const inCurrency = (francs: number) => (exchangeRate ? fcToUsd(francs, exchangeRate) : francs);

  const items = (draft.items ?? []).map((line, index) => {
    const where = `Ligne ${index + 1}`;
    const quantity = Number(line.quantity);
    let item: Omit<ProformaItem, "id" | "quantity" | "unitPrice" | "productCode">;
    let cataloguePrice: number | null = null;

    if (line.productId) {
      const product = catalogue.products.find((entry) => entry.id === Number(line.productId));
      if (!product) throw new Error(`${where} : ce produit n'existe plus. Choisissez-en un autre.`);
      const byPack = line.saleUnit === "pack";
      if (byPack && !hasPack(product)) throw new Error(`${where} : ${product.name} ne se vend pas en gros.`);
      item = {
        productId: product.id,
        serviceId: null,
        itemName: product.name,
        // Printed unit chosen on the line (piece, boite, rame...); it does not change the price.
        unit: clean(line.unit, 30) || (byPack ? describePack(product.packLabel, product.packSize) : product.unit || "piece"),
        packLabel: byPack ? product.packLabel : null,
        packSize: byPack ? Number(product.packSize) : null,
      };
      cataloguePrice = inCurrency(byPack ? Number(product.packPrice) : Number(product.sellingPrice));
    } else if (line.serviceId) {
      const service = catalogue.services.find((entry) => entry.id === Number(line.serviceId));
      if (!service) throw new Error(`${where} : ce service n'existe plus. Choisissez-en un autre.`);
      item = { productId: null, serviceId: service.id, itemName: service.name, unit: clean(line.unit, 30) || "service", packLabel: null, packSize: null };
      cataloguePrice = inCurrency(Number(service.unitPrice));
    } else {
      const itemName = clean(line.itemName, 160);
      if (!itemName) throw new Error(`${where} : choisissez un article ou ecrivez son nom.`);
      item = { productId: null, serviceId: null, itemName, unit: clean(line.unit, 30) || "piece", packLabel: null, packSize: null };
    }

    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(`${where} (${item.itemName}) : la quantite doit etre un nombre entier superieur a zero.`);
    }

    let unitPrice: number;
    if (options.canSetPrices) {
      unitPrice = line.unitPrice === undefined ? Number(cataloguePrice ?? 0) : Number(line.unitPrice);
    } else {
      const agreed = !sameMoney ? undefined : options.previousItems.find(
        (entry) =>
          entry.productId === item.productId &&
          entry.serviceId === item.serviceId &&
          (entry.packSize ?? null) === item.packSize &&
          (item.productId !== null || item.serviceId !== null || entry.itemName === item.itemName)
      );
      if (!agreed && cataloguePrice === null) {
        throw new Error(`${where} : seul un administrateur peut ajouter un article hors catalogue.`);
      }
      unitPrice = agreed ? agreed.unitPrice : Number(cataloguePrice);
    }
    unitPrice = roundAmount(unitPrice);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw new Error(`${where} (${item.itemName}) : le prix doit etre superieur a zero.`);
    }
    return { ...item, productCode: clean(line.productCode, 40), quantity, unitPrice };
  });

  if (items.length === 0) {
    throw new Error("Ajoutez au moins un article a la proforma.");
  }

  return { id: draft.id, clientName, clientPhone: clean(draft.clientPhone, 40), validUntil, note: clean(draft.note, 300), currency, exchangeRate, items };
}

export function proformaLineTotal(item: Pick<ProformaItem, "quantity" | "unitPrice">) {
  return roundAmount(item.quantity * item.unitPrice);
}

export function proformaTotal(proforma: { items: Array<Pick<ProformaItem, "quantity" | "unitPrice">> }) {
  return roundAmount(proforma.items.reduce((sum, item) => sum + proformaLineTotal(item), 0));
}

export function proformaReferencePrefix(year: number, deviceCode: string) {
  return `PF-${String(year).slice(-2)}-${deviceCode}-`;
}

export function buildProformaReference(prefix: string, number: number) {
  return `${prefix}${String(number).padStart(4, "0")}`;
}

function escapeHtml(value: string) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A4 proforma. autoPrint opens the print dialog when the page loads. */
export function buildProformaHtml(proforma: Proforma, options: { logoSrc: string; autoPrint: boolean; marks: DocumentMarks; info?: CompanyInfo }) {
  const rows = proforma.items
    .map(
      (item) => `
        <tr>
          <td class="code">${escapeHtml(item.productCode)}</td>
          <td><strong>${escapeHtml(item.itemName)}</strong></td>
          <td class="amount">${item.quantity}</td>
          <td>${escapeHtml(item.unit)}</td>
          <td class="amount">${formatMoney(item.unitPrice, proforma.currency)}</td>
          <td class="amount">${formatMoney(proformaLineTotal(item), proforma.currency)}</td>
        </tr>`
    )
    .join("");

  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>Facture proforma ${escapeHtml(proforma.reference)}</title>
    <style>
      @page { size: A4; margin: 14mm; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #16335b; background: #fff; font-size: 13px; }
      .sheet { max-width: 190mm; margin: 0 auto; padding: 8px; }
      .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 14px; border-bottom: 3px solid #1567d8; }
      .brand { display: flex; gap: 12px; align-items: center; }
      .brand img { width: 74px; height: 74px; object-fit: contain; }
      .brand h1 { margin: 0 0 4px; font-size: 21px; }
      .brand p { margin: 1px 0; color: #425a7a; font-size: 11.5px; }
      .title { text-align: right; }
      .title h2 { margin: 0 0 6px; font-size: 22px; letter-spacing: 0.04em; color: #1567d8; }
      .title p { margin: 2px 0; font-size: 12.5px; }
      .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 16px 0; }
      .card { border: 1px solid #d6e4f5; border-radius: 10px; padding: 10px 12px; background: #fafcff; }
      .card span { display: block; color: #5f7391; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
      .card strong { font-size: 15px; }
      table { width: 100%; border-collapse: collapse; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; }
      th { background: #eaf2fc; text-align: left; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.03em; }
      th, td { border: 1px solid #c9d9ec; padding: 7px 8px; vertical-align: top; }
      td.code { width: 80px; color: #425a7a; white-space: nowrap; }
      th.amount, td.amount { text-align: right; white-space: nowrap; }
      .total { display: flex; justify-content: space-between; width: 72mm; margin: 12px 0 0 auto; padding: 10px 12px; border: 1px solid #c9d9ec; border-radius: 10px; background: #eaf2fc; font-size: 16px; font-weight: 700; break-inside: avoid; }
      .note { margin-top: 12px; padding: 10px 12px; border-left: 4px solid #1567d8; background: #f4f8fd; }
      .closing { display: flex; justify-content: space-between; align-items: flex-end; gap: 18px; margin-top: 16px; break-inside: avoid; }
      .terms { max-width: 95mm; margin: 0; color: #5f7391; font-size: 11.5px; line-height: 1.5; }
      .signature { width: 72mm; text-align: center; color: #425a7a; font-size: 12px; }
      .signature p { margin: 0; padding-top: 5px; border-top: 1px solid #8aa4c4; }
      .footer { margin-top: 28px; padding-top: 6px; border-top: 1px solid #d6e4f5; text-align: center; color: #7a8ca6; font-size: 10.5px; }
      /* Printed: the address sits at the foot of every page, in the bottom margin. */
      /* Printed: the address sits at the foot of every page; an empty row of the same height keeps the text above it. */
      .page-frame { width: 100%; border-collapse: collapse; }
      .page-frame > tbody > tr > td, .page-frame > tfoot > tr > td { padding: 0; border: 0; }
      .footer-space { height: 0; }
      @media print {
        .footer { position: fixed; left: 0; right: 0; bottom: 0; margin: 0; background: #fff; }
        .footer-space { height: 12mm; }
      }${DOCUMENT_MARKS_CSS}
      @media print { .sheet { padding: 0; } }
    </style>
  </head>
  <body>
    <table class="page-frame"><tbody><tr><td>
    <div class="sheet">
      <div class="header">
        <div class="brand">
          <img src="${escapeHtml(options.logoSrc)}" alt="${COMPANY_NAME}" />
          <div>
            <h1>${COMPANY_NAME}</h1>
            ${companyInfoHtml(options.info ?? DEFAULT_COMPANY_INFO, { style: "bold" })}
          </div>
        </div>
        <div class="title">
          <h2>FACTURE PROFORMA</h2>
          <p><strong>${escapeHtml(proforma.reference)}</strong></p>
          <p>Date : ${escapeHtml(formatOrderDate(proforma.createdAt))}</p>
        </div>
      </div>

      <div class="cards">
        <div class="card"><span>Client</span><strong>${escapeHtml(proforma.clientName)}</strong>${
          proforma.clientPhone ? `<br />Tel : ${escapeHtml(proforma.clientPhone)}` : ""
        }</div>
        <div class="card"><span>Prix valables jusqu'au</span><strong>${escapeHtml(formatOrderDate(proforma.validUntil))}</strong></div>
      </div>

      <table>
        <thead>
          <tr><th>Code produit</th><th>Description</th><th class="amount">Quantité</th><th>Unité</th><th class="amount">Prix UN</th><th class="amount">PT</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="total"><span>Total</span><span>${formatMoney(proformaTotal(proforma), proforma.currency)}</span></div>
      ${proforma.note ? `<div class="note"><strong>Remarque :</strong> ${escapeHtml(proforma.note)}</div>` : ""}

      <div class="closing">
        <p class="terms">Ce document est une offre de prix. Il ne vaut ni facture de vente, ni recu de paiement. Les articles ne sont pas reserves : ils sont livres selon le stock disponible au moment de l'achat.</p>
        <div class="signature">
          ${documentMarksHtml(options.marks)}
          <p>Pour ${COMPANY_NAME}</p>
        </div>
      </div>
    </div>
    </td></tr></tbody><tfoot><tr><td><div class="footer-space"></div></td></tr></tfoot></table>
    <p class="footer">Q.CampTP, Avenue Kuya, route vers MUBI, en face du Bureau PAM - walikaletoworld.rt@gmail.com</p>
    ${options.autoPrint ? `<script>window.addEventListener("load", () => setTimeout(() => { window.focus(); window.print(); }, 150));</script>` : ""}
  </body>
</html>`;
}
