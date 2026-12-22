import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { EmptyState, Modal } from "./components/ui";
import { ClientDocumentsPanel } from "./components/ClientDocumentsPanel";
import { DocumentMarksPanel } from "./components/DocumentMarksPanel";
import { PurchaseOrdersTab } from "./components/PurchaseOrdersTab";
import { ProformasTab } from "./components/ProformasTab";
import { NO_DOCUMENT_MARKS } from "./lib/document-marks";
import { normalizeRate, readSavedRate, saveRate } from "./lib/currency";
import { canPriceAndDeleteProformas } from "./lib/proformas";
import type { ClientDocumentProfile, DocumentCurrency, DocumentMarks, Proforma } from "./types";
import { pendingUnitsByProduct, suggestOrderQuantity } from "./lib/purchase-orders";
import brandLogo from "../img/logo-walikale1.png";
// Same logo without the white margins, so it reads well at small sizes on screen.
import brandLogoCropped from "../img/logo-walikale-recadre.png";
import { repository } from "./lib/repository";
import { toLocalDay } from "./lib/sale-client";
import { isNetworkErrorMessage } from "./lib/audit-source";
import { describePack, hasPack, saleLineDisplay, unitsRequestedByProduct } from "./lib/packaging";
import { CREDIT_PAYMENT_METHOD, canSellOnCredit, formatDayFr, isDebtOverdue, paymentMethodLabel, roundMoney } from "./lib/credit";
import { COMPANY_ID_NAT, COMPANY_LEGAL_LINE, COMPANY_NAME, COMPANY_RCCM, describeCompanyInfoChanges } from "./lib/company";
import type {
  DebtPayment,
  ActivityHistoryItem,
  AppUser,
  Client,
  CybercafeSale,
  CybercafeSaleDraft,
  MikhmonSale,
  DashboardMetrics,
  ExpenseDraft,
  ExpenseItem,
  InvoiceSeriesInfo,
  Product,
  InitialStockItem,
  ProductDraft,
  PurchaseOrder,
  SaleDetail,
  SaleItemDraft,
  SaleServiceItemDraft,
  SaleDraft,
  SaleRecord,
  Service,
  ServiceDraft,
  SyncConflictBucket,
  SyncStatus,
  StockRow,
  SupplyHistoryItem,
  TabId,
  UserDraft,
  UserRole,
} from "./types";

const tabs: { id: TabId; label: string }[] = [
  { id: "dashboard", label: "Tableau de bord" },
  { id: "products", label: "Produits" },
  { id: "services", label: "Services" },
  { id: "expenses", label: "Depenses" },
  { id: "initial-stock", label: "Stock initial" },
  { id: "replenishments", label: "Reapprovisionnement" },
  { id: "orders", label: "Commandes" },
  { id: "sales", label: "Ventes" },
  { id: "proformas", label: "Proformas" },
  { id: "debts", label: "Dettes" },
  { id: "cybercafe", label: "Cybercafe" },
  { id: "current-stock", label: "Stock actuel" },
  { id: "utilisateurs", label: "Utilisateurs" },
  { id: "history", label: "Historique" },
];

const stockWeeklyLaborCostStorageKey = "walikale-stock-weekly-labor-cost";
const cybercafeReportEmailStorageKey = "walikale-cybercafe-report-email";
const defaultCybercafeReportEmail = "ahmadroberto09@gmail.com";
const previousCybercafeReportEmail = "walikaletoworld@gmail.com";

const productCategoryOptions = [
  "Papeterie",
  "Cahiers et registres",
  "Stylos et ecriture",
  "Papier et impressions",
  "Classement et archivage",
  "Fournitures scolaires",
  "Informatique et accessoires",
  "Impression et photocopie",
  "Boissons fraiches",
  "Biscuits et snacks",
  "Confiserie",
  "Hygiéne et entretien",
  "Divers boutique",
];

const productCategoryCodeMap: Record<string, string> = {
  Papeterie: "PAP",
  "Cahiers et registres": "CAH",
  "Stylos et ecriture": "STY",
  "Papier et impressions": "IMP",
  "Classement et archivage": "CLA",
  "Fournitures scolaires": "SCO",
  "Informatique et accessoires": "INF",
  "Impression et photocopie": "PHO",
  "Boissons fraiches": "BOI",
  "Biscuits et snacks": "SNK",
  Confiserie: "CNF",
  "Hygiéne et entretien": "HYG",
  "Divers boutique": "DIV",
};

const emptyDraft: ProductDraft = {
  code: "",
  name: "",
  category: productCategoryOptions[0],
  purchasePrice: 0,
  sellingPrice: 0,
  quantity: 0,
  unit: "piece",
  alertThreshold: 0,
  supplier: "",
};

const emptySaleDraft: SaleDraft = {
  clientId: null,
  paymentMethod: "Especes",
  items: [],
  serviceItems: [],
};

const emptyServiceDraft: ServiceDraft = {
  name: "",
  category: "",
  unitPrice: 0,
  description: "",
  active: true,
};

const emptyUserDraft: UserDraft = {
  fullName: "",
  username: "",
  email: "",
  role: "Employe",
  password: "",
};

const emptyExpenseDraft: ExpenseDraft = {
  detail: "",
  nature: "",
  amount: 0,
  date: new Date().toISOString().slice(0, 10),
  approvedBy: "",
  purpose: "",
};

const userRoles: UserRole[] = ["Administrateur", "Super admin", "Employe"];
type ModalId = "debtPayment" | "product" | "service" | "sale" | "user" | "saleDetail" | "password" | "replenishment" | "supplyHistory" | "expense" | "expenseReport" | "cybercafeSale" | "initialStockCorrection";
type ToastState = {
  tone: "success" | "error" | "info";
  message: string;
} | null;

type ConfirmState =
  | {
      title: string;
      message: string;
      actionLabel: string;
      tone?: "danger" | "default";
      onConfirm: () => Promise<void> | void;
    }
  | null;
type ProductSortKey = "code" | "name" | "category" | "purchasePrice" | "sellingPrice" | "alertThreshold";
type PasswordModalState = {
  userId: number;
  title: string;
  requireCurrentPassword: boolean;
};

type ExpenseReportDebtLine = {
  clientName: string;
  clientPhone: string;
  reference: string;
  date: string;
  dueDate: string | null;
  amount: number;
  balanceDue: number;
  overdue: boolean;
};

type ExpenseReportState = {
  periodLabel: string;
  totalSalesAmount: number;
  totalExpensesAmount: number;
  /** Money really received in the period: cash sales, down payments, debt repayments, cybercafe. */
  collectedAmount: number;
  /** Part of the period's sales still owed by clients. */
  periodUnpaidAmount: number;
  /** Old debts repaid during the period. */
  repaymentsAmount: number;
  /** Every debt still owed today, whatever the period. */
  outstandingDebtTotal: number;
  overdueDebtTotal: number;
  overdueDebtCount: number;
  debtLines: ExpenseReportDebtLine[];
  /** Collected money minus expenses. */
  netBalance: number;
  expenseCount: number;
  expenseItems: ExpenseItem[];
  conclusion: string;
  conclusionTone: "neutral" | "danger" | "warning" | "success";
  productLines: Array<{
    productId: number;
    productName: string;
    category: string;
    quantity: number;
    amount: number;
  }>;
  serviceLines: Array<{
    category: string;
    quantity: number;
    amount: number;
  }>;
  insights: string[];
};

type SyncSelectionState = {
  buckets: SyncConflictBucket[];
} | null;

type ReplenishmentDraft = {
  productId: number;
  quantity: number | "";
  purchasePrice: number;
  sellingPrice: number;
  supplier: string;
  lotNumber: string;
};

type SalesTrendPreset = "7d" | "30d" | "90d" | "month" | "year" | "custom";
type SalesTrendGrouping = "day" | "week" | "month" | "year";
type SalesTrendPoint = {
  key: string;
  label: string;
  amount: number;
  count: number;
  start: Date;
};
type MonthlyComparisonPoint = {
  key: string;
  label: string;
  salesAmount: number;
  expensesAmount: number;
};
type SalesPeriodPreset = "all" | "today" | "7d" | "30d" | "90d" | "month" | "year" | "custom";
type ExpenseReportPeriodPreset = "today" | "30d" | "month" | "year" | "all" | "custom";
type HistoryVisibilityPreset = "3m" | "6m" | "12m" | "all";
type HistoryCleanupPreset = 6 | 12 | 24 | "all";

function formatCurrency(value: number) {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `${safeValue % 1 === 0 ? safeValue.toFixed(0) : safeValue.toFixed(2)} FC`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildExpenseReportPrintHtml(options: {
  logoSrc: string;
  generatedAt: string;
  generatedBy: string;
  periodLabel: string;
  totalSalesAmount: number;
  totalExpensesAmount: number;
  collectedAmount: number;
  periodUnpaidAmount: number;
  outstandingDebtTotal: number;
  overdueDebtTotal: number;
  overdueDebtCount: number;
  debtLines: ExpenseReportDebtLine[];
  netBalance: number;
  conclusion: string;
  conclusionTone: "neutral" | "danger" | "warning" | "success";
  topProductLabel: string;
  topProductMeta: string;
  topCategoryLabel: string;
  topCategoryMeta: string;
  expensesCount: number;
  expensesAverageLabel: string;
  insights: string[];
  productLines: Array<{ productName: string; category: string; quantity: number; amount: number }>;
  serviceLines: Array<{ category: string; quantity: number; amount: number }>;
  expenses: ExpenseItem[];
}) {
  const productRows = options.productLines
    .map(
      (line) => `
        <tr>
          <td>${escapeHtml(line.productName)}</td>
          <td>${escapeHtml(line.category)}</td>
          <td>${line.quantity}</td>
          <td>${formatCurrency(line.amount)}</td>
        </tr>
      `
    )
    .join("");

  const debtRows =
    options.debtLines.length === 0
      ? `<tr><td colspan="7">Aucune dette client en cours.</td></tr>`
      : options.debtLines
          .map(
            (line) => `
        <tr>
          <td>${escapeHtml(line.clientName)}</td>
          <td>${escapeHtml(line.clientPhone)}</td>
          <td>${escapeHtml(line.reference)}</td>
          <td>${escapeHtml(line.date)}</td>
          <td>${escapeHtml(formatDayFr(line.dueDate))}</td>
          <td>${formatCurrency(line.balanceDue)}</td>
          <td>${line.overdue ? "<strong style='color:#b42318'>En retard</strong>" : "En cours"}</td>
        </tr>
      `
          )
          .join("");

  const serviceRows = options.serviceLines
    .map(
      (line) => `
        <tr>
          <td>${escapeHtml(line.category)}</td>
          <td>${line.quantity}</td>
          <td>${formatCurrency(line.amount)}</td>
        </tr>
      `
    )
    .join("");

  const expenseRows = options.expenses
    .map(
      (item) => `
        <tr>
          <td>${escapeHtml(item.date)}</td>
          <td>${escapeHtml(item.nature)}</td>
          <td>${escapeHtml(item.detail)}</td>
          <td>${formatCurrency(item.amount)}</td>
          <td>${escapeHtml(item.requestedBy)}</td>
          <td>${escapeHtml(item.approvedBy)}</td>
          <td>${escapeHtml(item.purpose)}</td>
        </tr>
      `
    )
    .join("");

  const insights = options.insights.map((insight) => `<p>${escapeHtml(insight)}</p>`).join("");

  return `
    <!DOCTYPE html>
    <html lang="fr">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Rapport financier</title>
        <style>
          * { box-sizing: border-box; }
          body {
            margin: 0;
            padding: 24px;
            font-family: "Segoe UI", Arial, sans-serif;
            color: #11233d;
            background: #f3f7fc;
          }
          .sheet {
            max-width: 920px;
            margin: 0 auto;
            background: #fff;
            border-radius: 18px;
            padding: 26px;
            box-shadow: 0 18px 48px rgba(15, 35, 65, 0.12);
          }
          .header {
            display: flex;
            justify-content: space-between;
            gap: 18px;
            align-items: flex-start;
            padding-bottom: 16px;
            border-bottom: 1px solid #dce9f7;
          }
          .brand-block {
            display: flex;
            align-items: center;
            gap: 16px;
            flex: 1;
          }
          .brand-logo {
            width: 84px;
            height: 84px;
            object-fit: contain;
            border-radius: 18px;
            border: 1px solid #d8e5f5;
            background: #fff;
            padding: 8px;
          }
          .brand-copy {
            display: grid;
            gap: 4px;
          }
          .kicker {
            margin: 0 0 6px;
            color: #1567d8;
            font-size: 11px;
            font-weight: 800;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          h1, h2, h3, h4, p { margin: 0; }
          .subtitle, .meta, .section-head p, .callout p {
            color: #5f7391;
          }
          .subtitle {
            margin-top: 6px;
            line-height: 1.55;
          }
          .shop-meta {
            color: #425a7a;
            font-size: 12px;
            line-height: 1.6;
          }
          .meta {
            display: grid;
            gap: 4px;
            text-align: right;
            font-size: 13px;
          }
          .summary {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 10px;
            margin: 18px 0;
          }
          .summary-card {
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid #dbe6ef;
            background: #fafcff;
          }
          .summary-card span {
            display: block;
            color: #5f7391;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            margin-bottom: 6px;
          }
          .summary-card strong {
            font-size: 20px;
          }
          .callout, .section {
            border: 1px solid #deebf7;
            border-radius: 14px;
            background: #fcfdff;
            padding: 16px;
            margin-top: 14px;
          }
          .highlights {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 10px;
            margin-top: 12px;
          }
          .highlight {
            padding: 12px;
            border-radius: 12px;
            border: 1px solid #d9e6f4;
            background: #fff;
          }
          .highlight span, .highlight small {
            color: #60738f;
          }
          .highlight strong {
            display: block;
            margin: 6px 0 4px;
            color: #16335b;
          }
          .section-head {
            margin-bottom: 10px;
          }
          .section-head p {
            margin-top: 4px;
            line-height: 1.55;
          }
          table {
            width: 100%;
            border-collapse: collapse;
          }
          th {
            text-align: left;
            padding: 10px 12px;
            background: #f4f8fd;
            color: #5f7391;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.04em;
          }
          td {
            padding: 10px 12px;
            border-bottom: 1px solid #e5edf6;
            vertical-align: top;
            font-size: 14px;
          }
          .footer {
            margin-top: 16px;
            padding-top: 12px;
            border-top: 1px solid #e5edf6;
            color: #5f7391;
            font-size: 11px;
            text-align: center;
          }
          .conclusion {
            margin-top: 16px;
            padding: 16px 18px;
            border-radius: 16px;
            border: 1px solid #cfe0f4;
            background: linear-gradient(135deg, #eef5ff 0%, #f8fbff 100%);
          }
          .conclusion.danger {
            border-color: #f1c7cd;
            background: linear-gradient(135deg, #fff1f3 0%, #fff8f9 100%);
          }
          .conclusion.warning {
            border-color: #f1ddb8;
            background: linear-gradient(135deg, #fff7e8 0%, #fffbf3 100%);
          }
          .conclusion.success {
            border-color: #c6e8d3;
            background: linear-gradient(135deg, #edf9f1 0%, #f8fdf9 100%);
          }
          .conclusion span {
            display: block;
            margin-bottom: 8px;
            color: #1567d8;
            font-size: 11px;
            font-weight: 800;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          .conclusion.danger span { color: #c1324a; }
          .conclusion.warning span { color: #b86a05; }
          .conclusion.success span { color: #137a43; }
          .conclusion strong {
            display: block;
            color: #102846;
            font-size: 16px;
            line-height: 1.6;
          }
          @media print {
            body {
              background: #fff;
              padding: 0;
            }
            .sheet {
              max-width: none;
              border-radius: 0;
              padding: 0;
              box-shadow: none;
            }
          }
          @media (max-width: 760px) {
            body { padding: 12px; }
            .sheet { padding: 18px; }
            .header, .summary, .highlights {
              display: grid;
              grid-template-columns: 1fr;
            }
            .brand-block {
              align-items: flex-start;
            }
            .meta {
              text-align: left;
            }
          }
        </style>
      </head>
      <body>
        <div class="sheet">
          <div class="header">
            <div class="brand-block">
              <img class="brand-logo" src="${escapeHtml(options.logoSrc)}" alt="Logo ${COMPANY_NAME}" />
              <div class="brand-copy">
                <p class="kicker">Rapport financier</p>
                <h1>${COMPANY_NAME}</h1>
                <p class="subtitle">Rapport complet des ventes et depenses pour impression papier ou export PDF.</p>
                <p class="shop-meta">
                  Q. Camp TP, avenue Kuya, route vers Mubi, en face du Bureau PAM<br />
                  Tel : +243 812681339 | E-mail : walikaletoworld.rt@gmail.com<br />
                  ${escapeHtml(COMPANY_LEGAL_LINE)}
                </p>
              </div>
            </div>
            <div class="meta">
              <span>Genere le ${escapeHtml(options.generatedAt)}</span>
              <span>Par ${escapeHtml(options.generatedBy)}</span>
              <span>Periode: ${escapeHtml(options.periodLabel)}</span>
            </div>
          </div>

          <div class="summary">
            <div class="summary-card"><span>Montant total vendu</span><strong>${formatCurrency(options.totalSalesAmount)}</strong></div>
            <div class="summary-card"><span>Argent encaisse</span><strong>${formatCurrency(options.collectedAmount)}</strong></div>
            <div class="summary-card"><span>Ventes de la periode non payees</span><strong>${formatCurrency(options.periodUnpaidAmount)}</strong></div>
            <div class="summary-card"><span>Dettes clients en cours</span><strong>${formatCurrency(options.outstandingDebtTotal)}</strong></div>
            <div class="summary-card"><span>Total des depenses</span><strong>${formatCurrency(options.totalExpensesAmount)}</strong></div>
            <div class="summary-card"><span>Solde (encaisse - depenses)</span><strong>${formatCurrency(options.netBalance)}</strong></div>
          </div>
          ${options.overdueDebtCount > 0
            ? `<section class="callout" style="border-color:#f4b4ae;background:#fff4f2;"><strong style="color:#b42318;">Attention : ${options.overdueDebtCount} dette(s) en retard pour ${formatCurrency(options.overdueDebtTotal)}.</strong></section>`
            : ""}

          <section class="callout">
            <h3>Lecture rapide</h3>
            <p style="margin-top: 8px;">
              ${options.netBalance >= 0
                ? `L'argent encaisse couvre les depenses avec un solde positif de ${formatCurrency(options.netBalance)}.`
                : `Les depenses depassent l'argent encaisse de ${formatCurrency(Math.abs(options.netBalance))}.`}
            </p>
            <div class="highlights">
              <div class="highlight">
                <span>Produit le plus vendeur</span>
                <strong>${escapeHtml(options.topProductLabel)}</strong>
                <small>${escapeHtml(options.topProductMeta)}</small>
              </div>
              <div class="highlight">
                <span>Service dominant</span>
                <strong>${escapeHtml(options.topCategoryLabel)}</strong>
                <small>${escapeHtml(options.topCategoryMeta)}</small>
              </div>
              <div class="highlight">
                <span>Nombre de depenses</span>
                <strong>${options.expensesCount}</strong>
                <small>${escapeHtml(options.expensesAverageLabel)}</small>
              </div>
            </div>
          </section>

          <section class="section">
            <div class="section-head">
              <h4>Resume et interpretation</h4>
              <p>Commentaires automatiques pour faciliter la lecture du rapport.</p>
            </div>
            <div class="callout">${insights}</div>
          </section>

          <section class="conclusion ${escapeHtml(options.conclusionTone)}">
            <span>Conclusion finale</span>
            <strong>${escapeHtml(options.conclusion)}</strong>
          </section>

          <section class="section">
            <div class="section-head">
              <h4>Dettes clients en cours</h4>
              <p>Ventes a credit pas encore payees entierement, a la date du rapport.</p>
            </div>
            <table>
              <thead><tr><th>Client</th><th>Telephone</th><th>Facture</th><th>Date</th><th>A payer avant</th><th>Reste a payer</th><th>Statut</th></tr></thead>
              <tbody>${debtRows}</tbody>
            </table>
          </section>

          <section class="section">
            <div class="section-head">
              <h4>Ventes par produit</h4>
              <p>Quels produits ont genere le plus de chiffre d'affaires.</p>
            </div>
            <table>
              <thead><tr><th>Produit</th><th>Categorie</th><th>Quantite vendue</th><th>Montant vendu</th></tr></thead>
              <tbody>${productRows}</tbody>
            </table>
          </section>

          <section class="section">
            <div class="section-head">
              <h4>Repartition par categorie</h4>
              <p>Vue detaillee des services et activites vendus.</p>
            </div>
            <table>
              <thead><tr><th>Service / activite</th><th>Quantite totale</th><th>Total genere</th></tr></thead>
              <tbody>${serviceRows}</tbody>
            </table>
          </section>

          <section class="section">
            <div class="section-head">
              <h4>Journal des depenses</h4>
              <p>Liste detaillee des depenses qui impactent le resultat.</p>
            </div>
            <table>
              <thead><tr><th>Date</th><th>Nature</th><th>Detail</th><th>Montant</th><th>Utilisateur</th><th>Approuve par</th><th>Usage</th></tr></thead>
              <tbody>${expenseRows}</tbody>
            </table>
          </section>

          <div class="footer">
            <p>Document genere par ${COMPANY_NAME} pour suivi financier interne.</p>
          </div>
        </div>
        <script>
          window.addEventListener("load", () => {
            setTimeout(() => {
              window.focus();
              window.print();
            }, 150);
          });
        </script>
      </body>
    </html>
  `;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function normalizeText(value: string) {
  return value.toLowerCase().trim();
}

function parseSaleDate(value: string) {
  const normalized = value.trim();
  const frenchMatch = normalized.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (frenchMatch) {
    const [, day, month, year] = frenchMatch;
    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  const isoMatch = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return new Date(Number(year), Number(month) - 1, Number(day));
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function endOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function startOfWeek(date: Date) {
  const normalized = startOfDay(date);
  const day = normalized.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(normalized, diff);
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfYear(date: Date) {
  return new Date(date.getFullYear(), 0, 1);
}

function subtractMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setMonth(next.getMonth() - months);
  next.setHours(0, 0, 0, 0);
  return next;
}

function getProductCategoryCode(category: string) {
  const directCode = productCategoryCodeMap[category];
  if (directCode) {
    return directCode;
  }

  const normalized = category
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim();
  const words = normalized.split(/\s+/).filter(Boolean);

  if (words.length >= 2) {
    return (words[0][0] + words[1][0] + (words[2]?.[0] ?? "X")).toUpperCase();
  }

  return normalized.slice(0, 3).toUpperCase().padEnd(3, "X") || "PRD";
}

function buildNextProductCode(category: string, products: Product[]) {
  const prefix = `PAP-${getProductCategoryCode(category)}-`;
  const nextIndex =
    products.reduce((max, product) => {
      if (!product.code.startsWith(prefix)) {
        return max;
      }

      const numericPart = Number(product.code.slice(prefix.length));
      return Number.isFinite(numericPart) ? Math.max(max, numericPart) : max;
    }, 0) + 1;

  return `${prefix}${String(nextIndex).padStart(3, "0")}`;
}

function toInputDateValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** A cybercafe cash entry in the sales list: "Cybercafe - Total caisse (note)". */
function describeCybercafeEntry(entry: CybercafeSale) {
  const tariff = entry.quantity > 1 ? `${entry.quantity} x ${entry.tariffName}` : entry.tariffName;
  const note = entry.note?.trim();
  return `Cybercafe - ${tariff || "Caisse"}${note ? ` (${note})` : ""}`;
}

/** Products and services always listed A to Z, so they are quick to find. */
function sortByName<T>(items: T[], nameOf: (item: T) => string) {
  return [...items].sort((left, right) => nameOf(left).localeCompare(nameOf(right), "fr", { sensitivity: "base", numeric: true }));
}

function formatDateOnly(value: string) {
  const parsed = parseSaleDate(value);
  return parsed
    ? parsed.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" })
    : value;
}

function getTrendLabel(date: Date, grouping: SalesTrendGrouping) {
  if (grouping === "day") {
    return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
  }

  if (grouping === "week") {
    return `Sem. ${date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" })}`;
  }

  if (grouping === "month") {
    return date.toLocaleDateString("fr-FR", { month: "short", year: "numeric" });
  }

  return String(date.getFullYear());
}

function extractHistorySubject(details: string) {
  const text = details.trim();
  const patterns = [
    /^Creation utilisateur\s+(.+)$/i,
    /^Creation client\s+(.+)$/i,
    /^Creation produit\s+(.+)$/i,
    /^Mise a jour produit\s+(.+)$/i,
    /^Mot de passe mis a jour pour\s+(.+)$/i,
    /^Changement de role vers\s+(.+)$/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  return text;
}

function formatHistoryAction(entry: ActivityHistoryItem) {
  const details = entry.details.trim();
  const target = entry.target.toLowerCase();

  if (/mot de passe mis a jour/i.test(details)) {
    return "Mot de passe reinitialise";
  }

  if (/reinitialisation d'acces utilisateur/i.test(details)) {
    return "Acces utilisateur reinitialise";
  }

  if (/creation utilisateur/i.test(details)) {
    return "Utilisateur cree";
  }

  if (/creation client/i.test(details)) {
    return "Client cree";
  }

  if (/creation produit/i.test(details)) {
    return "Produit cree";
  }

  if (/mise a jour produit/i.test(details)) {
    return "Produit modifie";
  }

  if (/suppression produit/i.test(details)) {
    return "Produit supprime";
  }

  if (/suppression utilisateur/i.test(details)) {
    return "Utilisateur supprime";
  }

  if (/changement de role/i.test(details)) {
    return "Role utilisateur modifie";
  }

  if (/vente\s+/i.test(details) || target.includes("vente")) {
    return entry.action === "Suppression" ? "Vente supprimee" : "Vente enregistree";
  }

  if (target.includes("reapprovisionnement") || /reapprovisionnement/i.test(details)) {
    return "Reapprovisionnement ajoute";
  }

  if (target.includes("stock initial")) {
    return "Stock initial ajoute";
  }

  if (/nouvelle serie de facturation/i.test(details)) {
    return "Serie de facturation modifiee";
  }

  if (/reinitialisation du cycle de stock apres inventaire/i.test(details)) {
    return "Inventaire reinitialise";
  }

  if (target.includes("expense") || target.includes("depense") || /depense engagee/i.test(details)) {
    return "Depense engagee";
  }

  return entry.action;
}

function formatHistoryDetails(entry: ActivityHistoryItem) {
  const details = entry.details.trim();

  if (/mot de passe mis a jour pour/i.test(details)) {
    return extractHistorySubject(details);
  }

  if (/creation utilisateur/i.test(details)) {
    const subject = extractHistorySubject(details);
    return subject && subject !== details ? `${subject}${entry.target ? ` - ${entry.target.replace(/^Utilisateur\s*/i, "").trim()}` : ""}` : details;
  }

  if (/creation client/i.test(details) || /creation produit/i.test(details) || /mise a jour produit/i.test(details)) {
    return extractHistorySubject(details);
  }

  if (/changement de role vers/i.test(details)) {
    return `${entry.target} - ${details.replace(/^Changement de role vers\s+/i, "Role: ").trim()}`;
  }

  if (/vente\s+/i.test(details)) {
    return details;
  }

  return details;
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function buildReplenishmentTemplateCsvContent() {
  return [
    "product_code,product_name,quantity,purchase_price,selling_price,supplier,lot_number",
    "PAP-PAP-001,Classeur,10,4.2,6,Papeterie Kivu,LOT-AOUT-001",
  ].join("\n");
}

function getRoleBadgeClass(role: string) {
  if (role === "Super admin") {
    return "user-role-badge super-admin";
  }

  if (role === "Administrateur") {
    return "user-role-badge admin";
  }

  return "user-role-badge employee";
}

function createSaleLine(productId = 0): SaleItemDraft {
  return {
    productId,
    quantity: 1,
    saleUnit: "unit",
  };
}

function createSaleServiceLine(serviceId = 0): SaleServiceItemDraft {
  return {
    serviceId,
    quantity: 1,
  };
}

function createEmptyReplenishmentDraft(products: Product[]): ReplenishmentDraft {
  const firstProduct = products[0];

  return {
    productId: firstProduct?.id ?? 0,
    quantity: "",
    purchasePrice: firstProduct?.purchasePrice ?? 0,
    sellingPrice: firstProduct?.sellingPrice ?? 0,
    supplier: firstProduct?.supplier ?? "",
    lotNumber: "",
  };
}

function buildNextSupplyLotNumber(history: SupplyHistoryItem[]) {
  const today = new Date();
  const dateKey = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
  const prefix = `LOT-${dateKey}-`;
  const highestSequence = history.reduce((highest, entry) => {
    const lotNumber = entry.lotNumber?.trim().toUpperCase() ?? "";
    if (!lotNumber.startsWith(prefix)) return highest;
    const sequence = Number(lotNumber.slice(prefix.length));
    return Number.isInteger(sequence) && sequence > highest ? sequence : highest;
  }, 0);
  return `${prefix}${String(highestSequence + 1).padStart(3, "0")}`;
}

const sessionStorageKey = "walikale-active-user-id";

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("replenishments");
  const [products, setProducts] = useState<Product[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [debtPayments, setDebtPayments] = useState<DebtPayment[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [proformas, setProformas] = useState<Proforma[]>([]);
  const [clientProfiles, setClientProfiles] = useState<ClientDocumentProfile[]>([]);
  const [documentMarks, setDocumentMarks] = useState<DocumentMarks>(NO_DOCUMENT_MARKS);
  // Off at each start: signing a document stays a choice.
  const [signDocuments, setSignDocuments] = useState(false);
  // Currency of the A4 invoice being printed (the sale stays in francs).
  const [invoiceMoneyDraft, setInvoiceMoneyDraft] = useState<{ currency: DocumentCurrency; rate: string }>({ currency: "CDF", rate: "" });
  const [saleCreditDraft, setSaleCreditDraft] = useState({ phone: "", amountPaid: "", dueDate: "" });
  const [debtPaymentDraft, setDebtPaymentDraft] = useState<{ saleId: number; amount: string; paymentMethod: string; note: string } | null>(null);
  const [debtPaymentError, setDebtPaymentError] = useState("");
  const [debtFilter, setDebtFilter] = useState<"open" | "overdue" | "paid" | "all">("open");
  const [debtSearch, setDebtSearch] = useState("");
  const [cybercafeSales, setCybercafeSales] = useState<CybercafeSale[]>([]);
  const [mikhmonSales, setMikhmonSales] = useState<MikhmonSale[]>([]);
  const [currentStock, setCurrentStock] = useState<StockRow[]>([]);
  const [invoiceSeriesInfo, setInvoiceSeriesInfo] = useState<InvoiceSeriesInfo | null>(null);
  const [deviceCodeDraft, setDeviceCodeDraft] = useState("");
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    available: false,
    online: true,
    lastSyncedAt: null,
    pendingChanges: 0,
  });
  const [syncBusy, setSyncBusy] = useState(false);
  // One sync at a time (manual or automatic); a ref because state updates arrive too late to block a second call.
  const syncInFlightRef = useRef(false);
  const autoSyncRef = useRef<(trigger: "startup" | "online" | "interval") => Promise<void>>(async () => undefined);
  const autoSyncRetryAtRef = useRef(0);
  const lastAutoSyncErrorRef = useRef("");
  const internetDownRef = useRef(false);
  const [supplyHistory, setSupplyHistory] = useState<SupplyHistoryItem[]>([]);
  const [initialStocks, setInitialStocks] = useState<InitialStockItem[]>([]);
  const [initialStockCorrection, setInitialStockCorrection] = useState<{ productId: number; quantity: string; reason: string }>({
    productId: 0,
    quantity: "",
    reason: "",
  });
  const [activityHistory, setActivityHistory] = useState<ActivityHistoryItem[]>([]);
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    totalStock: 0,
    totalProducts: 0,
    dailySales: 18,
    suppliers: 0,
    totalSalesAmount: 0,
    totalExpenses: 0,
    netSalesAmount: 0,
  });
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  // Client name typed at the sale (free text); empty means "Client comptoir".
  const [saleClientName, setSaleClientName] = useState("");
  const [serviceDraft, setServiceDraft] = useState<ServiceDraft>(emptyServiceDraft);
  const [serviceModalMode, setServiceModalMode] = useState<"create" | "edit">("create");
  const [userDraft, setUserDraft] = useState<UserDraft>(emptyUserDraft);
  const [expenseDraft, setExpenseDraft] = useState<ExpenseDraft>(emptyExpenseDraft);
  const [expenseReport, setExpenseReport] = useState<ExpenseReportState | null>(null);
  const [saleDraft, setSaleDraft] = useState<SaleDraft>(emptySaleDraft);
  const [cybercafeSaleDraft, setCybercafeSaleDraft] = useState<CybercafeSaleDraft>({ tariffId: 0, quantity: 1, date: new Date().toISOString().slice(0, 10), paymentMethod: "Especes", note: "" });
  const [cybercafeSearch, setCybercafeSearch] = useState("");
  const [cybercafeReportStart, setCybercafeReportStart] = useState(() => toInputDateValue(startOfMonth(new Date())));
  const [cybercafeReportEnd, setCybercafeReportEnd] = useState(() => toInputDateValue(new Date()));
  const [cybercafeReportEmail, setCybercafeReportEmail] = useState(() => {
    const savedEmail = localStorage.getItem(cybercafeReportEmailStorageKey);
    return !savedEmail || savedEmail === previousCybercafeReportEmail ? defaultCybercafeReportEmail : savedEmail;
  });
  const mikhmonFileInputRef = useRef<HTMLInputElement>(null);
  const [replenishmentDraft, setReplenishmentDraft] = useState<ReplenishmentDraft>(createEmptyReplenishmentDraft([]));
  const [saleDateDraft, setSaleDateDraft] = useState(() => toLocalDay());
  const [saleError, setSaleError] = useState("");
  const [userError, setUserError] = useState("");
  const [userMessage, setUserMessage] = useState("");
  const [selectedSaleDetail, setSelectedSaleDetail] = useState<SaleDetail | null>(null);
  const [invoiceMessage, setInvoiceMessage] = useState("");
  const [activeModal, setActiveModal] = useState<ModalId | null>(null);
  const [productModalMode, setProductModalMode] = useState<"create" | "edit">("create");
  const [toast, setToast] = useState<ToastState>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [serviceSearch, setServiceSearch] = useState("");
  const [productSortKey, setProductSortKey] = useState<ProductSortKey>("name");
  const [productSortDirection, setProductSortDirection] = useState<"asc" | "desc">("asc");
  const [globalSearch, setGlobalSearch] = useState("");
  const [saleSearch, setSaleSearch] = useState("");
  const [dashboardSalesPreset, setDashboardSalesPreset] = useState<SalesPeriodPreset>("month");
  const [dashboardSalesStart, setDashboardSalesStart] = useState(() => toInputDateValue(startOfMonth(new Date())));
  const [dashboardSalesEnd, setDashboardSalesEnd] = useState(() => toInputDateValue(new Date()));
  const [salesPeriodPreset, setSalesPeriodPreset] = useState<SalesPeriodPreset>("all");
  const [salesPeriodStart, setSalesPeriodStart] = useState(() => toInputDateValue(addDays(new Date(), -29)));
  const [salesPeriodEnd, setSalesPeriodEnd] = useState(() => toInputDateValue(new Date()));
  const [salesTrendPreset, setSalesTrendPreset] = useState<SalesTrendPreset>("30d");
  const [salesTrendGrouping, setSalesTrendGrouping] = useState<SalesTrendGrouping>("day");
  const [salesTrendStart, setSalesTrendStart] = useState(() => toInputDateValue(addDays(new Date(), -29)));
  const [salesTrendEnd, setSalesTrendEnd] = useState(() => toInputDateValue(new Date()));
  const [stockSearch, setStockSearch] = useState("");
  const [stockCategoryFilter, setStockCategoryFilter] = useState("Tous");
  const [stockStatusFilter, setStockStatusFilter] = useState("Tous");
  const [userSearch, setUserSearch] = useState("");
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expenseReportPeriodPreset, setExpenseReportPeriodPreset] = useState<ExpenseReportPeriodPreset>("month");
  const [expenseReportPeriodStart, setExpenseReportPeriodStart] = useState(() => toInputDateValue(startOfMonth(new Date())));
  const [expenseReportPeriodEnd, setExpenseReportPeriodEnd] = useState(() => toInputDateValue(new Date()));
  const [historySearch, setHistorySearch] = useState("");
  const [historyVisibilityPreset, setHistoryVisibilityPreset] = useState<HistoryVisibilityPreset>("12m");
  const [historyCleanupPreset, setHistoryCleanupPreset] = useState<HistoryCleanupPreset>(12);
  const [historyCleanupBusy, setHistoryCleanupBusy] = useState(false);
  const [supplyHistorySearch, setSupplyHistorySearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [startupIssue, setStartupIssue] = useState("");
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("recover-password") === "1"
  );
  const [passwordRecoveryEmail, setPasswordRecoveryEmail] = useState("");
  const [passwordRecoveryDraft, setPasswordRecoveryDraft] = useState({ password: "", confirmation: "" });
  const [passwordRecoveryMessage, setPasswordRecoveryMessage] = useState("");
  const [passwordRecoveryError, setPasswordRecoveryError] = useState("");
  const [passwordRecoveryBusy, setPasswordRecoveryBusy] = useState(false);
  const [passwordModalState, setPasswordModalState] = useState<PasswordModalState | null>(null);
  const [passwordDraft, setPasswordDraft] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [syncSelectionState, setSyncSelectionState] = useState<SyncSelectionState>(null);
  const [expenseReportBusy, setExpenseReportBusy] = useState(false);
  const [stockWeeklyLaborCost, setStockWeeklyLaborCost] = useState(50000);
  const currentDraftCategory = draft.category ?? productCategoryOptions[0];
  const visibleProductCategoryOptions = productCategoryOptions.includes(currentDraftCategory)
    ? productCategoryOptions
    : [currentDraftCategory, ...productCategoryOptions];
  const suggestedProductCode = buildNextProductCode(currentDraftCategory, products);
  const isSuperAdmin = currentUser?.role === "Super admin";
  const isAdministrator = currentUser?.role === "Administrateur";
  const canViewReplenishmentAmounts = isSuperAdmin;
  const canManageUsers = isSuperAdmin;
  const canManageInventory = isSuperAdmin || isAdministrator;
  const canCreateInventory = isSuperAdmin || isAdministrator;
  const canEditInventory = isSuperAdmin;
  const canDeleteInventory = isSuperAdmin;
  const canManageInventoryCycles = isSuperAdmin;
  const canManageExpenses = isSuperAdmin || isAdministrator;
  const canCreateSales = Boolean(currentUser);
  const canSellCredit = canSellOnCredit(currentUser?.role);
  const isCreditSaleDraft = saleDraft.paymentMethod === CREDIT_PAYMENT_METHOD;
  const debtToday = toLocalDay();
  const repaidBySale = debtPayments.reduce((map, payment) => {
    map.set(payment.saleId, (map.get(payment.saleId) ?? 0) + payment.amount);
    return map;
  }, new Map<number, number>());
  const creditSales = sales.filter((sale) => sale.isCredit);
  const openDebts = creditSales.filter((sale) => sale.balanceDue > 0);
  const overdueDebts = openDebts.filter((sale) => isDebtOverdue(sale.balanceDue, sale.dueDate, debtToday));
  const totalOpenDebt = roundMoney(openDebts.reduce((sum, sale) => sum + sale.balanceDue, 0));
  const totalOverdueDebt = roundMoney(overdueDebts.reduce((sum, sale) => sum + sale.balanceDue, 0));
  const totalRepaid = roundMoney(debtPayments.reduce((sum, payment) => sum + payment.amount, 0));
  /** Money received at the sale itself (cash sale, or down payment of a credit sale). */
  const paidAtSale = (sale: SaleRecord) => roundMoney(sale.amountPaid - (repaidBySale.get(sale.id) ?? 0));
  const filteredDebts = creditSales
    .filter((sale) => {
      const overdue = isDebtOverdue(sale.balanceDue, sale.dueDate, debtToday);
      if (debtFilter === "open" && sale.balanceDue <= 0) return false;
      if (debtFilter === "overdue" && !overdue) return false;
      if (debtFilter === "paid" && sale.balanceDue > 0) return false;
      const query = normalizeText(debtSearch);
      return !query || [sale.clientName, sale.clientPhone, sale.reference].some((value) => normalizeText(String(value)).includes(query));
    })
    .sort((left, right) => {
      const leftOverdue = isDebtOverdue(left.balanceDue, left.dueDate, debtToday) ? 0 : 1;
      const rightOverdue = isDebtOverdue(right.balanceDue, right.dueDate, debtToday) ? 0 : 1;
      return leftOverdue - rightOverdue || String(left.dueDate ?? "").localeCompare(String(right.dueDate ?? "")) || right.id - left.id;
    });
  const debtPaymentSale = debtPaymentDraft ? sales.find((sale) => sale.id === debtPaymentDraft.saleId) ?? null : null;

  function renderDebtStatus(sale: { isCredit: boolean; balanceDue: number; dueDate: string | null }) {
    if (!sale.isCredit) {
      return <span className="debt-none">-</span>;
    }
    if (sale.balanceDue <= 0) {
      return <span className="debt-badge paid">Soldee</span>;
    }
    if (isDebtOverdue(sale.balanceDue, sale.dueDate, debtToday)) {
      return <span className="debt-badge overdue">En retard - {formatCurrency(sale.balanceDue)}</span>;
    }
    return <span className="debt-badge open">Reste {formatCurrency(sale.balanceDue)}</span>;
  }

  function openDebtPayment(saleId: number) {
    setDebtPaymentDraft({ saleId, amount: "", paymentMethod: "Especes", note: "" });
    setDebtPaymentError("");
    setActiveModal("debtPayment");
  }

  async function handleDebtPaymentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!debtPaymentDraft || !debtPaymentSale) {
      return;
    }
    setDebtPaymentError("");
    const amount = Number(debtPaymentDraft.amount);
    try {
      await repository.createDebtPayment({
        saleId: debtPaymentDraft.saleId,
        amount,
        paymentMethod: debtPaymentDraft.paymentMethod,
        note: debtPaymentDraft.note,
      });
      const remaining = roundMoney(debtPaymentSale.balanceDue - amount);
      await loadData();
      closeModal();
      setDebtPaymentDraft(null);
      showToast(
        "success",
        remaining > 0
          ? `Versement enregistre pour ${debtPaymentSale.clientName}. Reste a payer : ${formatCurrency(remaining)}.`
          : `Versement enregistre : la dette de ${debtPaymentSale.clientName} est soldee.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Le versement n'a pas pu etre enregistre.";
      setDebtPaymentError(message);
      showToast("error", message);
    }
  }
  const visibleTabs = tabs.filter((tab) => {
    if (canManageUsers) {
      return true;
    }

    if (isAdministrator) {
      return !["utilisateurs", "history"].includes(tab.id);
    }

    return !["initial-stock", "replenishments", "orders", "utilisateurs", "history"].includes(tab.id);
  });

  useEffect(() => {
    const activeTabVisible = visibleTabs.some((tab) => tab.id === activeTab);
    if (!activeTabVisible && visibleTabs.length > 0) {
      setActiveTab(visibleTabs[0].id);
    }
  }, [activeTab, visibleTabs]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const savedWeeklyLaborCost = window.localStorage.getItem(stockWeeklyLaborCostStorageKey);

    if (savedWeeklyLaborCost !== null) {
      const parsedWeeklyLaborCost = Number(savedWeeklyLaborCost);
      if (Number.isFinite(parsedWeeklyLaborCost)) {
        setStockWeeklyLaborCost(parsedWeeklyLaborCost);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(stockWeeklyLaborCostStorageKey, String(stockWeeklyLaborCost));
  }, [stockWeeklyLaborCost]);

  async function loadData() {
    setLoading(true);
    setStartupIssue("");

    if (!currentUser) {
      const settled = await Promise.allSettled([repository.listUsers()]);
      const errors = settled
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason)));

      const nextUsers = settled[0].status === "fulfilled" ? settled[0].value : [];

      setUsers(nextUsers);
      setSyncStatus((current) => ({
        ...current,
        available: Boolean(window.desktopApi && repository.hasSupabaseConfig),
        online: typeof navigator !== "undefined" ? navigator.onLine : current.online,
      }));

      if (errors.length > 0) {
        console.error("Chargement initial de connexion incomplet:", errors);
        const message = errors[0] ?? "Une erreur est survenue pendant l'ouverture de l'application.";
        setStartupIssue(message);
      }

      setLoading(false);
      return;
    }

    const settled = await Promise.allSettled([
      repository.getSyncStatus(),
      repository.listProducts(),
      repository.listServices(),
      repository.listClients(),
      repository.listExpenses(),
      repository.listUsers(),
      repository.listSales(),
      repository.getSupplyHistory(),
      repository.getActivityHistory(),
      repository.getDashboardMetrics(),
      repository.getCurrentStock(),
      repository.getInvoiceSeriesInfo(),
      repository.listCybercafeSales(),
      repository.listMikhmonSales(),
      repository.listInitialStocks(),
      repository.listDebtPayments(),
      repository.listPurchaseOrders(),
      repository.getDocumentMarks(),
      repository.listProformas(),
      repository.listClientDocumentProfiles(),
    ]);

    const errors = settled
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason)));

    const nextSyncStatus =
      settled[0].status === "fulfilled"
        ? settled[0].value
        : { available: Boolean(window.desktopApi), online: true, lastSyncedAt: null, pendingChanges: 0 };
    const nextProducts = settled[1].status === "fulfilled" ? settled[1].value : [];
    const nextServices = settled[2].status === "fulfilled" ? settled[2].value : [];
    const nextClients = settled[3].status === "fulfilled" ? settled[3].value : [];
    const nextExpenses = settled[4].status === "fulfilled" ? settled[4].value : [];
    const nextUsers = settled[5].status === "fulfilled" ? settled[5].value : [];
    const nextSales = settled[6].status === "fulfilled" ? settled[6].value : [];
    const nextHistory = settled[7].status === "fulfilled" ? settled[7].value : [];
    const nextActivityHistory = settled[8].status === "fulfilled" ? settled[8].value : [];
    const nextMetrics =
      settled[9].status === "fulfilled"
        ? settled[9].value
        : { totalStock: 0, totalProducts: 0, dailySales: 0, suppliers: 0, totalSalesAmount: 0, totalExpenses: 0, netSalesAmount: 0 };
    const nextCurrentStock = settled[10].status === "fulfilled" ? settled[10].value : [];
    const nextInvoiceSeriesInfo = settled[11].status === "fulfilled" ? settled[11].value : null;
    const nextCybercafeSales = settled[12].status === "fulfilled" ? settled[12].value : [];
    const nextMikhmonSales = settled[13].status === "fulfilled" ? settled[13].value : [];
    const nextInitialStocks = settled[14].status === "fulfilled" ? settled[14].value : [];
    const nextDebtPayments = settled[15].status === "fulfilled" ? settled[15].value : [];
    const nextPurchaseOrders = settled[16].status === "fulfilled" ? settled[16].value : [];

    setProducts(sortByName(nextProducts, (item) => item.name));
    setServices(sortByName(nextServices, (item) => item.name));
    setClients(nextClients);
    setExpenses(nextExpenses);
    setUsers(nextUsers);
    setSales(nextSales);
    setSupplyHistory(nextHistory);
    setInitialStocks(nextInitialStocks);
    setDebtPayments(nextDebtPayments);
    setPurchaseOrders(nextPurchaseOrders);
    setProformas(settled[18].status === "fulfilled" ? settled[18].value : []);
    setClientProfiles(settled[19].status === "fulfilled" ? settled[19].value : []);
    setDocumentMarks(settled[17].status === "fulfilled" ? settled[17].value : NO_DOCUMENT_MARKS);
    setActivityHistory(nextActivityHistory);
    setMetrics(nextMetrics);
    setCurrentStock(sortByName(nextCurrentStock, (item) => item.productName));
    setInvoiceSeriesInfo(nextInvoiceSeriesInfo);
    setCybercafeSales(nextCybercafeSales);
    setMikhmonSales(nextMikhmonSales);
    setSyncStatus(nextSyncStatus);
    setSaleDraft((current) => ({
      ...current,
      items:
        current.items.length > 0
          ? current.items.map((item) => ({
              ...item,
              productId: item.productId || nextProducts[0]?.id || 0,
            }))
          : [],
      serviceItems:
        current.serviceItems.length > 0
          ? current.serviceItems.map((item) => ({
              ...item,
              serviceId: item.serviceId || nextServices[0]?.id || 0,
            }))
          : [],
    }));

    if (errors.length > 0) {
      console.error("Chargement initial incomplet:", errors);
      const message = errors[0] ?? "Une erreur est survenue pendant le chargement de l'application.";
      setStartupIssue(message);
      showToast("error", `Chargement incomplet: ${message}`);
    }

    setLoading(false);
  }

  useEffect(() => {
    if (repository.hasSupabaseConfig && !window.desktopApi && !currentUser) {
      setLoading(false);
      return;
    }

    void loadData();
  }, [currentUser]);

  useEffect(() => {
    async function refreshSyncIndicator() {
      try {
        const nextStatus = await repository.getSyncStatus();
        setSyncStatus(nextStatus);
      } catch {
        setSyncStatus((current) => ({
          ...current,
          online: typeof navigator !== "undefined" ? navigator.onLine : current.online,
        }));
      }
    }

    function handleConnectivityChange() {
      void refreshSyncIndicator();
    }

    window.addEventListener("online", handleConnectivityChange);
    window.addEventListener("offline", handleConnectivityChange);

    return () => {
      window.removeEventListener("online", handleConnectivityChange);
      window.removeEventListener("offline", handleConnectivityChange);
    };
  }, []);

  // Automatic sending of the changes made without Internet (desktop only, once logged in).
  useEffect(() => {
    if (!window.desktopApi || !repository.hasSupabaseConfig || !currentUser) {
      return;
    }

    function handleOnline() {
      void autoSyncRef.current("online");
    }
    function handleOffline() {
      reportInternetReachable(false);
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const startupTimer = window.setTimeout(() => void autoSyncRef.current("startup"), 5_000);
    const interval = window.setInterval(() => void autoSyncRef.current("interval"), 30_000);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearTimeout(startupTimer);
      window.clearInterval(interval);
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (saleDraft.paymentMethod !== CREDIT_PAYMENT_METHOD || saleCreditDraft.phone) {
      return;
    }
    const known = clients.find((client) => client.name.trim().toLowerCase() === saleClientName.trim().toLowerCase());
    if (known?.phone) {
      setSaleCreditDraft((current) => (current.phone ? current : { ...current, phone: known.phone }));
    }
  }, [saleClientName, saleDraft.paymentMethod]);

  useEffect(() => {
    if (!activeModal) {
      return;
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setActiveModal(null);
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [activeModal]);

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeout = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (!repository.hasSupabaseConfig && users.length === 0) {
      setCurrentUser(null);
      return;
    }

    const savedUserId = window.sessionStorage.getItem(sessionStorageKey);

    if (!savedUserId && !repository.hasSupabaseConfig) {
      return;
    }

    let cancelled = false;

    void repository.restoreUserSession(savedUserId ? Number(savedUserId) : 0).then((restoredUser) => {
      if (cancelled) {
        return;
      }

      if (restoredUser) {
        // Keep the same object when nothing changed: a new one would reload all data, which reloads the users,
        // which runs this effect again, in an endless loop.
        setCurrentUser((current) =>
          current && JSON.stringify(current) === JSON.stringify(restoredUser) ? current : restoredUser
        );
        return;
      }

      window.sessionStorage.removeItem(sessionStorageKey);
      setCurrentUser(null);
    });

    return () => {
      cancelled = true;
    };
  }, [users]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }

    if (visibleTabs.some((tab) => tab.id === activeTab)) {
      return;
    }

    setActiveTab("dashboard");
  }, [activeTab, currentUser, visibleTabs]);

  function closeModal() {
    setActiveModal(null);
    setSaleError("");
    setInvoiceMessage("");
    setReplenishmentDraft(createEmptyReplenishmentDraft(products));
    setServiceDraft(emptyServiceDraft);
    setExpenseDraft(emptyExpenseDraft);
    setExpenseReport(null);
    setPasswordModalState(null);
    setPasswordDraft({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    });
    setPasswordError("");
  }

  function showToast(tone: "success" | "error" | "info", message: string) {
    setToast({ tone, message });
  }

  function showAccessDenied(message: string) {
    showToast("error", message);
  }

  function askConfirmation(state: NonNullable<ConfirmState>) {
    setConfirmState(state);
  }

  function handleGlobalSearchChange(value: string) {
    setGlobalSearch(value);
    setProductSearch(value);
    setServiceSearch(value);
    setSaleSearch(value);
    setStockSearch(value);
    setExpenseSearch(value);
    setUserSearch(value);
    setHistorySearch(value);
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");

    const query = normalizeText(loginIdentifier);
    const password = loginPassword.trim();

    if (!query) {
      setLoginError("Saisissez votre identifiant ou votre adresse e-mail.");
      return;
    }

    if (!password) {
      setLoginError("Saisissez votre mot de passe.");
      return;
    }

    try {
      setLoginBusy(true);
      const authenticatedUser = await repository.authenticateUser({
        identifier: loginIdentifier,
        password: loginPassword,
      });

      if (!authenticatedUser) {
        setLoginError("Identifiant ou mot de passe incorrect.");
        return;
      }

      await loadData();
      setCurrentUser(authenticatedUser);
      window.sessionStorage.setItem(sessionStorageKey, String(authenticatedUser.id));
      setLoginIdentifier("");
      setLoginPassword("");
      showToast("success", `Bienvenue ${authenticatedUser.fullName}.`);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Connexion impossible.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function handlePasswordRecoveryRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordRecoveryError("");
    setPasswordRecoveryMessage("");

    try {
      setPasswordRecoveryBusy(true);
      await repository.requestPasswordReset(passwordRecoveryEmail);
      setPasswordRecoveryMessage("Si ce compte existe, un lien de reinitialisation vient d'etre envoye. Verifiez votre boite e-mail.");
    } catch (error) {
      setPasswordRecoveryError(error instanceof Error ? error.message : "Impossible d'envoyer le lien de reinitialisation.");
    } finally {
      setPasswordRecoveryBusy(false);
    }
  }

  async function handlePasswordRecoveryCompletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordRecoveryError("");
    setPasswordRecoveryMessage("");

    if (passwordRecoveryDraft.password !== passwordRecoveryDraft.confirmation) {
      setPasswordRecoveryError("La confirmation du mot de passe ne correspond pas.");
      return;
    }

    try {
      setPasswordRecoveryBusy(true);
      await repository.completePasswordRecovery(passwordRecoveryDraft.password);
      setPasswordRecoveryDraft({ password: "", confirmation: "" });
      setPasswordRecoveryMode(false);
      window.history.replaceState({}, "", window.location.pathname);
      showToast("success", "Mot de passe mis a jour. Vous pouvez maintenant vous connecter.");
    } catch (error) {
      setPasswordRecoveryError(error instanceof Error ? error.message : "Impossible de finaliser la reinitialisation.");
    } finally {
      setPasswordRecoveryBusy(false);
    }
  }

  function openPasswordRecovery() {
    setPasswordRecoveryMode(true);
    setPasswordRecoveryEmail(loginIdentifier.includes("@") ? loginIdentifier : "");
    setPasswordRecoveryDraft({ password: "", confirmation: "" });
    setPasswordRecoveryError("");
    setPasswordRecoveryMessage("");
  }

  function closePasswordRecovery() {
    setPasswordRecoveryMode(false);
    setPasswordRecoveryError("");
    setPasswordRecoveryMessage("");
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("recover-password") === "1") {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }

  async function handleLogout() {
    await repository.logoutUser();
    window.sessionStorage.removeItem(sessionStorageKey);
    setCurrentUser(null);
    setActiveModal(null);
    setConfirmState(null);
    setLoginError("");
    setLoginIdentifier("");
    setLoginPassword("");
    showToast("info", "Vous avez ete deconnecte.");
  }

  function handleProductSort(key: ProductSortKey) {
    if (productSortKey === key) {
      setProductSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }

    setProductSortKey(key);
    setProductSortDirection("asc");
  }

  function getProductSortIndicator(key: ProductSortKey) {
    if (productSortKey !== key) {
      return " <>";
    }

    return productSortDirection === "asc" ? " ^" : " v";
  }

  async function handleConfirmAction() {
    if (!confirmState) {
      return;
    }

    try {
      setConfirmBusy(true);
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  function openProductCreateModal() {
    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'ajouter un produit.");
      return;
    }

    setProductModalMode("create");
    setEditingProductId(null);
    setDraft(emptyDraft);
    setActiveModal("product");
  }

  function openServiceModal() {
    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'enregistrer un service.");
      return;
    }

    setServiceModalMode("create");
    setServiceDraft(emptyServiceDraft);
    setActiveModal("service");
  }

  function openServiceEditModal(service: Service) {
    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas de modifier un service.");
      return;
    }

    setServiceModalMode("edit");
    setServiceDraft({
      name: service.name,
      category: service.category,
      unitPrice: service.unitPrice,
      description: service.description,
      active: service.active,
    });
    setActiveModal("service");
  }

  function openSaleModal() {
    if (!canCreateSales) {
      showAccessDenied("Veuillez vous connecter pour enregistrer une vente.");
      return;
    }

    setSaleError("");
    setSaleDateDraft(toLocalDay());
    setSaleClientName("");
    setSelectedSaleDetail(null);
    setSaleDraft((current) => ({
      ...current,
      items: current.items,
      serviceItems: current.serviceItems.length > 0 ? current.serviceItems : [],
    }));
    setActiveModal("sale");
  }

  function openCybercafeSaleModal() {
    if (!canCreateSales) {
      showAccessDenied("Veuillez vous connecter pour enregistrer une recette cybercafe.");
      return;
    }

    setCybercafeSaleDraft({
      tariffId: 0,
      quantity: 1,
      amount: 0,
      date: new Date().toISOString().slice(0, 10),
      paymentMethod: "Especes",
      note: "",
    });
    setActiveModal("cybercafeSale");
  }

  async function handleCybercafeSaleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const nextSales = await repository.createCybercafeSale(cybercafeSaleDraft);
      setCybercafeSales(nextSales);
      setActiveModal(null);
      showToast("success", "Recette cybercafe enregistree avec succes.");
      void loadData();
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'enregistrer cette recette.");
    }
  }

  async function handleMikhmonFileImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      showToast("error", "Selectionnez un fichier CSV exporte depuis Mikhmon.");
      return;
    }
    try {
      const summary = await repository.importMikhmonCsv(file.name, await file.text());
      setMikhmonSales(await repository.listMikhmonSales());
      showToast("success", `Import Mikhmon termine : ${summary.imported} ticket(s), ${formatCurrency(summary.totalAmount)}. ${summary.skipped ? `${summary.skipped} doublon(s) ignore(s).` : ""}`);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'importer le rapport Mikhmon.");
    }
  }

  function sendCybercafeReportByEmail() {
    const recipient = cybercafeReportEmail.trim();
    if (!recipient) {
      showToast("error", "Saisissez l'adresse e-mail du responsable.");
      return;
    }
    const period = cybercafeReportStart || cybercafeReportEnd
      ? `du ${cybercafeReportStart ? formatDateOnly(cybercafeReportStart) : "debut"} au ${cybercafeReportEnd ? formatDateOnly(cybercafeReportEnd) : "aujourd'hui"}`
      : "pour tout l'historique";
    const body = [
      `RAPPORT CYBERCAFE - ${COMPANY_NAME.toUpperCase()}`,
      `Periode : ${period}`,
      `Envoye par : ${currentUser?.fullName ?? currentUser?.username ?? "Utilisateur inconnu"}`,
      "",
      `Recettes saisies en caisse : ${formatCurrency(cybercafeCashTotal)}`,
      `Jours de caisse saisis : ${new Set(filteredCybercafeSales.map((sale) => sale.date)).size}`,
      `Ventes analysees depuis Mikhmon : ${formatCurrency(cybercafeAnalysis.total)}`,
      `Tickets Mikhmon importes : ${filteredMikhmonSales.length}`,
      `Ecart Mikhmon / caisse : ${formatCurrency(cybercafeDifference)}`,
      "",
      `Conclusion : ${cybercafeConclusion}`,
    ].join("\n");
    window.location.href = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(`Rapport Cybercafe ${period}`)}&body=${encodeURIComponent(body)}`;
  }

  function updateCybercafeReportEmail(value: string) {
    if (!isSuperAdmin) {
      showToast("error", "Seul le super-admin peut modifier l'adresse e-mail du responsable.");
      return;
    }
    setCybercafeReportEmail(value);
    localStorage.setItem(cybercafeReportEmailStorageKey, value);
  }

  function openUserModal() {
    if (!canManageUsers) {
      showAccessDenied("Seul le super administrateur peut ajouter un utilisateur.");
      return;
    }

    setUserError("");
    setUserDraft(emptyUserDraft);
    setActiveModal("user");
  }

  function openReplenishmentModal(product?: Product) {
    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'enregistrer un approvisionnement.");
      return;
    }

    if (products.length === 0) {
      showAccessDenied("Ajoutez d'abord un produit avant de faire un approvisionnement.");
      return;
    }

    const selectedProduct = product ?? products[0];
    setReplenishmentDraft({
      productId: selectedProduct.id,
      quantity: "",
      purchasePrice: selectedProduct.purchasePrice,
      sellingPrice: selectedProduct.sellingPrice,
      supplier: selectedProduct.supplier,
      lotNumber: buildNextSupplyLotNumber(supplyHistory),
    });
    setActiveModal("replenishment");
  }

  function openExpenseModal() {
    if (!canManageExpenses) {
      showAccessDenied("Votre profil ne permet pas d'enregistrer une depense.");
      return;
    }

    setExpenseDraft({
      ...emptyExpenseDraft,
      approvedBy: currentUser?.fullName ?? "",
      date: new Date().toISOString().slice(0, 10),
    });
    setActiveModal("expense");
  }

  async function openExpenseReportModal() {
    try {
      setExpenseReportBusy(true);
      const reportToday = startOfDay(new Date());
      let reportRangeStart = startOfMonth(reportToday);
      let reportRangeEnd = endOfDay(reportToday);

      if (expenseReportPeriodPreset === "today") {
        reportRangeStart = reportToday;
        reportRangeEnd = endOfDay(reportToday);
      } else if (expenseReportPeriodPreset === "30d") {
        reportRangeStart = addDays(reportToday, -29);
        reportRangeEnd = endOfDay(reportToday);
      } else if (expenseReportPeriodPreset === "year") {
        reportRangeStart = startOfYear(reportToday);
        reportRangeEnd = endOfDay(reportToday);
      } else if (expenseReportPeriodPreset === "all") {
        reportRangeStart = new Date(2000, 0, 1);
        reportRangeEnd = endOfDay(reportToday);
      } else if (expenseReportPeriodPreset === "custom") {
        const customStart = expenseReportPeriodStart ? parseSaleDate(expenseReportPeriodStart) : null;
        const customEnd = expenseReportPeriodEnd ? parseSaleDate(expenseReportPeriodEnd) : null;
        reportRangeStart = customStart ? startOfDay(customStart) : startOfMonth(reportToday);
        reportRangeEnd = customEnd ? endOfDay(customEnd) : endOfDay(reportToday);
      }

      if (reportRangeStart.getTime() > reportRangeEnd.getTime()) {
        showToast("error", "La date de debut du rapport doit etre avant la date de fin.");
        return;
      }

      const filteredSales = sales.filter((sale) => {
        const saleDate = parseSaleDate(sale.date);
        if (!saleDate) {
          return false;
        }

        const normalized = startOfDay(saleDate);
        return normalized.getTime() >= reportRangeStart.getTime() && normalized.getTime() <= reportRangeEnd.getTime();
      });
      const filteredExpenses = expenses.filter((item) => {
        const expenseDate = parseSaleDate(item.date);
        if (!expenseDate) {
          return false;
        }

        const normalized = startOfDay(expenseDate);
        return normalized.getTime() >= reportRangeStart.getTime() && normalized.getTime() <= reportRangeEnd.getTime();
      });
      const filteredCybercafeSales = cybercafeSales.filter((sale) => {
        const saleDate = parseSaleDate(sale.date);
        if (!saleDate) return false;
        const normalized = startOfDay(saleDate);
        return normalized.getTime() >= reportRangeStart.getTime() && normalized.getTime() <= reportRangeEnd.getTime();
      });
      const periodLabel =
        expenseReportPeriodPreset === "today"
          ? "Aujourd'hui"
          : expenseReportPeriodPreset === "30d"
            ? "30 derniers jours"
            : expenseReportPeriodPreset === "month"
              ? "Mois en cours"
              : expenseReportPeriodPreset === "year"
                ? "Annee en cours"
                : expenseReportPeriodPreset === "all"
                  ? "Toutes les periodes"
                  : `Du ${formatDateOnly(expenseReportPeriodStart)} au ${formatDateOnly(expenseReportPeriodEnd)}`;

      const saleDetails = await Promise.all(filteredSales.map((sale) => repository.getSaleDetail(sale.id)));
      const productTotals = new Map<number, { productId: number; productName: string; category: string; quantity: number; amount: number }>();
      const serviceTotals = new Map<string, { category: string; quantity: number; amount: number }>();

      saleDetails.filter((detail): detail is SaleDetail => Boolean(detail)).forEach((detail) => {
        detail.items.forEach((item) => {
          if (item.lineType === "service") {
            const category = item.productName.trim() || item.category?.trim() || "Service";
            const existingService = serviceTotals.get(category);
            serviceTotals.set(category, {
              category,
              quantity: (existingService?.quantity ?? 0) + item.quantity,
              amount: (existingService?.amount ?? 0) + item.lineTotal,
            });
          } else {
            const product = products.find((entry) => entry.id === item.productId);
            const category = product?.category?.trim() || item.category?.trim() || "Autre";
            const productKey = item.productId ?? 0;
            const existingProduct = productTotals.get(productKey);
            productTotals.set(productKey, {
              productId: productKey,
              productName: item.productName,
              category,
              quantity: (existingProduct?.quantity ?? 0) + item.quantity,
              amount: (existingProduct?.amount ?? 0) + item.lineTotal,
            });
          }
        });
      });

      filteredCybercafeSales.forEach((sale) => {
        const category = `Cybercafe - ${sale.tariffName}`;
        const existingService = serviceTotals.get(category);
        serviceTotals.set(category, {
          category,
          quantity: (existingService?.quantity ?? 0) + sale.quantity,
          amount: (existingService?.amount ?? 0) + sale.amount,
        });
      });

      const cybercafeAmount = filteredCybercafeSales.reduce((sum, sale) => sum + sale.amount, 0);
      const totalSalesAmount = filteredSales.reduce((sum, sale) => sum + sale.amount, 0) + cybercafeAmount;
      const totalExpensesAmount = filteredExpenses.reduce((sum, item) => sum + item.amount, 0);
      // Credit: only money really received counts in the balance; what clients still owe is shown apart.
      const isInReportRange = (value: string) => {
        const day = parseSaleDate(value);
        if (!day) return false;
        const normalized = startOfDay(day);
        return normalized.getTime() >= reportRangeStart.getTime() && normalized.getTime() <= reportRangeEnd.getTime();
      };
      const repaymentsAmount = roundMoney(
        debtPayments.filter((payment) => isInReportRange(payment.paidOn)).reduce((sum, payment) => sum + payment.amount, 0)
      );
      const collectedAmount = roundMoney(
        filteredSales.reduce((sum, sale) => sum + paidAtSale(sale), 0) + repaymentsAmount + cybercafeAmount
      );
      const periodUnpaidAmount = roundMoney(filteredSales.reduce((sum, sale) => sum + sale.balanceDue, 0));
      const debtLines: ExpenseReportDebtLine[] = openDebts
        .map((sale) => ({
          clientName: sale.clientName,
          clientPhone: sale.clientPhone,
          reference: sale.reference,
          date: sale.date,
          dueDate: sale.dueDate,
          amount: sale.amount,
          balanceDue: sale.balanceDue,
          overdue: isDebtOverdue(sale.balanceDue, sale.dueDate, toLocalDay()),
        }))
        .sort((left, right) => Number(right.overdue) - Number(left.overdue) || String(left.dueDate ?? "").localeCompare(String(right.dueDate ?? "")));
      const overdueLines = debtLines.filter((line) => line.overdue);
      const overdueDebtTotal = roundMoney(overdueLines.reduce((sum, line) => sum + line.balanceDue, 0));
      const netBalance = collectedAmount - totalExpensesAmount;
      const expenseRatio = collectedAmount > 0 ? totalExpensesAmount / collectedAmount : totalExpensesAmount > 0 ? Infinity : 0;
      const topProduct = [...productTotals.values()].sort((left, right) => right.amount - left.amount)[0] ?? null;
      const topService = [...serviceTotals.values()].sort((left, right) => right.amount - left.amount)[0] ?? null;
      const insights: string[] = [];

      if (totalSalesAmount === 0 && totalExpensesAmount === 0) {
        insights.push("Aucune vente ni depense n'a ete enregistree sur la periode analysee.");
      } else if (totalSalesAmount === 0 && totalExpensesAmount > 0) {
        insights.push("Des depenses ont ete engagees sans vente enregistree, ce qui place l'activite en deficit total sur la periode.");
      } else if (netBalance < 0) {
        insights.push(
          `Les depenses depassent l'argent encaisse de ${formatCurrency(Math.abs(netBalance))}. Une reduction des charges, une hausse des ventes ou le recouvrement des dettes est a envisager.`
        );
      } else if (expenseRatio >= 0.85) {
        insights.push(
          `Les ventes couvrent les depenses, mais la marge reste faible: ${formatCurrency(netBalance)} seulement apres charges.`
        );
      } else {
        insights.push(`Les ventes couvrent les depenses avec un excedent de ${formatCurrency(netBalance)} sur la periode.`);
      }

      if (Number.isFinite(expenseRatio) && collectedAmount > 0) {
        insights.push(`Les depenses representent environ ${(expenseRatio * 100).toFixed(1)}% de l'argent encaisse.`);
      }

      if (periodUnpaidAmount > 0) {
        insights.push(
          `Sur les ventes de la periode, ${formatCurrency(periodUnpaidAmount)} n'est pas encore paye par les clients (ventes a credit) et n'est pas compte dans le solde.`
        );
      }

      if (repaymentsAmount > 0) {
        insights.push(`Les clients ont rembourse ${formatCurrency(repaymentsAmount)} de dettes pendant la periode.`);
      }

      if (overdueLines.length > 0) {
        insights.push(
          `Attention : ${overdueLines.length} dette(s) client en retard pour ${formatCurrency(overdueDebtTotal)}. Relancez les clients concernes.`
        );
      } else if (debtLines.length > 0) {
        insights.push(`Dettes clients en cours a ce jour : ${formatCurrency(totalOpenDebt)}, aucune en retard.`);
      }

      if (topProduct) {
        insights.push(
          `Le produit le plus contributif est ${topProduct.productName}, avec ${topProduct.quantity} unite(s) pour ${formatCurrency(topProduct.amount)}.`
        );
      }

      if (topService) {
        insights.push(
          `Le service le plus rentable est ${topService.category}, avec ${topService.quantity} operation(s) pour ${formatCurrency(topService.amount)}.`
        );
      }

      if (filteredExpenses.length > 0) {
        insights.push(`La depense moyenne par operation est de ${formatCurrency(totalExpensesAmount / filteredExpenses.length)}.`);
      }

      let comparativeConclusion = "Conclusion: activite stable, mais les indicateurs restent insuffisants pour une interpretation comparative detaillee.";
      let comparativeConclusionTone: ExpenseReportState["conclusionTone"] = "neutral";
      if (totalSalesAmount === 0 && totalExpensesAmount === 0) {
        comparativeConclusion =
          "Conclusion: aucune activite exploitable n'a ete observee sur cette periode, donc aucune comparaison fiable entre ventes et depenses n'est possible.";
        comparativeConclusionTone = "neutral";
      } else if (totalSalesAmount === 0 && totalExpensesAmount > 0) {
        comparativeConclusion =
          "Conclusion: la periode est en echec financier total, car des depenses ont ete engagees sans aucune vente pour les compenser.";
        comparativeConclusionTone = "danger";
      } else if (netBalance < 0) {
        comparativeConclusion = `Conclusion: la periode se termine en perte de ${formatCurrency(
          Math.abs(netBalance)
        )}. Les depenses n'ont pas ete bien calibrees par rapport aux ventes.`;
        comparativeConclusionTone = "danger";
      } else if (expenseRatio >= 0.95) {
        comparativeConclusion =
          "Conclusion: l'activite reste positive, mais elle est tres fragile. Les depenses absorbent presque tout le chiffre d'affaires.";
        comparativeConclusionTone = "warning";
      } else if (expenseRatio >= 0.75) {
        comparativeConclusion =
          "Conclusion: les ventes couvrent les depenses, mais la marge reste limitee. Une meilleure maitrise des charges ameliorerait le resultat.";
        comparativeConclusionTone = "warning";
      } else if (expenseRatio >= 0.45) {
        comparativeConclusion =
          "Conclusion: les depenses semblent globalement bien calibrees par rapport aux ventes, avec un equilibre d'exploitation satisfaisant.";
        comparativeConclusionTone = "neutral";
      } else {
        comparativeConclusion =
          "Conclusion: l'activite est bien rentable sur cette periode, avec des depenses bien maitrisees par rapport aux ventes.";
        comparativeConclusionTone = "success";
      }

      insights.push(comparativeConclusion);

      setExpenseReport({
        periodLabel,
        totalSalesAmount,
        totalExpensesAmount,
        collectedAmount,
        periodUnpaidAmount,
        repaymentsAmount,
        outstandingDebtTotal: totalOpenDebt,
        overdueDebtTotal,
        overdueDebtCount: overdueLines.length,
        debtLines,
        netBalance,
        expenseCount: filteredExpenses.length,
        expenseItems: filteredExpenses,
        conclusion: comparativeConclusion,
        conclusionTone: comparativeConclusionTone,
        productLines: [...productTotals.values()].sort((left, right) => right.amount - left.amount),
        serviceLines: [...serviceTotals.values()].sort((left, right) => right.amount - left.amount),
        insights,
      });
      setActiveModal("expenseReport");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible de generer le rapport complet.");
    } finally {
      setExpenseReportBusy(false);
    }
  }

  function openSupplyHistoryModal() {
    setSupplyHistorySearch("");
    setActiveModal("supplyHistory");
  }

  function openPasswordModal(user: AppUser, requireCurrentPassword: boolean) {
    const isOwnAccount = user.id === currentUser?.id;

    if (!isOwnAccount && !canManageUsers) {
      showAccessDenied("Seul le super administrateur peut reinitialiser le mot de passe d'un autre utilisateur.");
      return;
    }

    setPasswordError("");
    setPasswordDraft({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    });
    setPasswordModalState({
      userId: user.id,
      title: requireCurrentPassword
        ? "Changer mon mot de passe"
        : `Reinitialiser le mot de passe de ${user.fullName}`,
      requireCurrentPassword,
    });
    setActiveModal("password");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (productModalMode === "edit" && !canEditInventory) {
      showAccessDenied("Seul le super administrateur peut modifier un produit.");
      return;
    }

    if (productModalMode !== "edit" && !canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'ajouter un produit.");
      return;
    }

    if (!draft.name.trim() || !draft.supplier.trim()) {
      return;
    }

    try {
      if (productModalMode === "edit") {
        // Edits the product information only: quantities change through initial stock and replenishments.
        if (editingProductId === null) {
          return;
        }
        await repository.updateProductDetails(editingProductId, {
          code: draft.code ?? "",
          name: draft.name.trim(),
          category: draft.category ?? "Papeterie",
          purchasePrice: Number(draft.purchasePrice),
          sellingPrice: Number(draft.sellingPrice),
          unit: draft.unit ?? "piece",
          alertThreshold: Number(draft.alertThreshold ?? 0),
          supplier: draft.supplier.trim(),
          packLabel: draft.packLabel ?? null,
          packSize: draft.packSize ?? null,
          packPrice: draft.packPrice ?? null,
        });
      } else {
        await repository.saveProduct({
          ...draft,
          code: suggestedProductCode,
          name: draft.name.trim(),
          supplier: draft.supplier.trim(),
          quantity: Number(draft.quantity),
          purchasePrice: Number(draft.purchasePrice),
          sellingPrice: Number(draft.sellingPrice),
          alertThreshold: Number(draft.alertThreshold ?? 0),
        });
      }
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'enregistrer le produit.");
      return;
    }

    setDraft(emptyDraft);
    setEditingProductId(null);
    await loadData();
    closeModal();
    showToast("success", productModalMode === "edit" ? "Produit mis a jour avec succes." : "Produit enregistre avec succes.");
  }

  function openInitialStockCorrection(productId: number) {
    if (!isSuperAdmin) {
      showAccessDenied("Seul le super administrateur peut corriger le stock initial.");
      return;
    }

    const current = initialStockByProduct.get(productId) ?? 0;
    setInitialStockCorrection({ productId, quantity: String(current), reason: "" });
    setActiveModal("initialStockCorrection");
  }

  async function handleInitialStockCorrectionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isSuperAdmin) {
      showAccessDenied("Seul le super administrateur peut corriger le stock initial.");
      return;
    }

    try {
      await repository.correctInitialStock({
        productId: initialStockCorrection.productId,
        quantity: Number(initialStockCorrection.quantity),
        reason: initialStockCorrection.reason,
      });
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible de corriger le stock initial.");
      return;
    }

    await loadData();
    closeModal();
    showToast("success", "Stock initial corrige. La correction est visible dans l'historique d'activite.");
  }

  async function handleDelete(id: number) {
    if (!canDeleteInventory) {
      showAccessDenied("Seul le super administrateur peut supprimer un produit.");
      return;
    }

    await repository.deleteProduct(id);
    await loadData();
    showToast("success", "Produit supprime avec succes.");
  }

  function handleEdit(product: Product) {
    if (!canEditInventory) {
      showAccessDenied("Seul le super administrateur peut modifier un produit.");
      return;
    }

    setProductModalMode("edit");
    setEditingProductId(product.id);
    setDraft({
      code: product.code,
      name: product.name,
      category: product.category,
      purchasePrice: product.purchasePrice,
      sellingPrice: product.sellingPrice,
      quantity: product.quantity,
      unit: product.unit,
      alertThreshold: product.alertThreshold,
      supplier: product.supplier,
      packLabel: product.packLabel,
      packSize: product.packSize,
      packPrice: product.packPrice,
    });
    setActiveModal("product");
  }

  async function handleServiceSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canCreateInventory) {
      showToast("error", "Votre profil ne permet pas d'enregistrer un service.");
      return;
    }

    try {
      const nextServices = await repository.saveService(serviceDraft);
      setServices(sortByName(nextServices, (item) => item.name));
      setServiceModalMode("create");
      setServiceDraft(emptyServiceDraft);
      setActiveModal(null);
      showToast("success", serviceModalMode === "edit" ? "Service mis a jour avec succes." : "Service enregistre avec succes.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'enregistrer ce service.");
    }
  }

  async function handleReplenishmentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'enregistrer un approvisionnement.");
      return;
    }

    const selectedProduct = products.find((item) => item.id === replenishmentDraft.productId);

    if (!selectedProduct) {
      showToast("error", "Selectionnez un produit valide a approvisionner.");
      return;
    }

    const replenishmentQuantity = Number(replenishmentDraft.quantity);

    if (!replenishmentQuantity || replenishmentQuantity <= 0) {
      showToast("error", "La quantite d'approvisionnement doit etre superieure a zero.");
      return;
    }

    const lotNumber = replenishmentDraft.lotNumber.trim();
    if (!lotNumber) {
      showToast("error", "Le numero de lot est obligatoire pour chaque approvisionnement.");
      return;
    }

    await repository.saveProduct({
      code: selectedProduct.code,
      name: selectedProduct.name,
      category: selectedProduct.category,
      // Administrators replenish existing stock but cannot view or alter its cost data.
      purchasePrice: isSuperAdmin ? Number(replenishmentDraft.purchasePrice) : selectedProduct.purchasePrice,
      sellingPrice: Number(replenishmentDraft.sellingPrice),
      quantity: replenishmentQuantity,
      unit: selectedProduct.unit,
      alertThreshold: selectedProduct.alertThreshold,
      supplier: replenishmentDraft.supplier.trim() || selectedProduct.supplier,
      replenishmentLotNumber: lotNumber,
    });

    await loadData();
    closeModal();
    showToast("success", "Approvisionnement enregistre avec succes.");
  }

  async function handleExpenseSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canManageExpenses) {
      showAccessDenied("Votre profil ne permet pas d'enregistrer une depense.");
      return;
    }

    await repository.saveExpense({
      detail: expenseDraft.detail.trim(),
      nature: expenseDraft.nature.trim(),
      amount: Number(expenseDraft.amount),
      date: expenseDraft.date,
      approvedBy: expenseDraft.approvedBy.trim(),
      purpose: expenseDraft.purpose.trim(),
    });

    await loadData();
    closeModal();
    showToast("success", "Depense enregistree avec succes.");
  }

  async function handleSaleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaleError("");

    if (!canCreateSales) {
      setSaleError("Votre profil ne permet pas d'enregistrer une vente.");
      showToast("error", "Votre profil ne permet pas d'enregistrer une vente.");
      return;
    }

    if (saleHasInsufficientStock) {
      setSaleError("Stock insuffisant sur un ou plusieurs produits.");
      showToast("error", "Stock insuffisant sur un ou plusieurs produits.");
      return;
    }

    try {
      await repository.createSale({
        clientId: null,
        clientName: saleClientName,
        soldOn: saleDateDraft,
        paymentMethod: saleDraft.paymentMethod,
        ...(saleDraft.paymentMethod === CREDIT_PAYMENT_METHOD
          ? {
              clientPhone: saleCreditDraft.phone,
              creditAmountPaid: Number(saleCreditDraft.amountPaid || 0),
              dueDate: saleCreditDraft.dueDate,
            }
          : {}),
        items: saleDraft.items.map((item) => ({
          productId: Number(item.productId),
          quantity: Number(item.quantity),
          saleUnit: item.saleUnit === "pack" ? "pack" : "unit",
        })),
        serviceItems: saleDraft.serviceItems.map((item) => ({
          serviceId: Number(item.serviceId),
          quantity: Number(item.quantity),
        })),
      });

      setSaleClientName("");
      setSaleCreditDraft({ phone: "", amountPaid: "", dueDate: "" });
      setSaleDateDraft(toLocalDay());
      setSaleDraft({
        clientId: null,
        paymentMethod: "Especes",
        items: [],
        serviceItems: [],
      });
      await loadData();
      closeModal();
      showToast("success", "Vente enregistree avec succes.");
    } catch (error) {
      setSaleError(error instanceof Error ? error.message : "La vente a echoue.");
      showToast("error", error instanceof Error ? error.message : "La vente a echoue.");
    }
  }

  async function handleUserSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUserError("");
    setUserMessage("");

    if (!canManageUsers) {
      setUserError("Seul le super administrateur peut ajouter un utilisateur.");
      showToast("error", "Seul le super administrateur peut ajouter un utilisateur.");
      return;
    }

    try {
      const result = await repository.saveUser({
        fullName: userDraft.fullName.trim(),
        username: userDraft.username.trim(),
        email: userDraft.email.trim(),
        role: userDraft.role,
        password: userDraft.password,
      });

      setUsers(result.users);
      if (window.desktopApi) {
        const nextStatus = await repository.getSyncStatus();
        setSyncStatus(nextStatus);
      }
      setUserDraft(emptyUserDraft);
      setUserMessage(result.notice ?? "Utilisateur ajoute avec succes.");
      closeModal();
      showToast("success", result.notice ?? "Utilisateur ajoute avec succes.");
    } catch (error) {
      setUserError(error instanceof Error ? error.message : "Impossible d'ajouter cet utilisateur.");
      showToast("error", error instanceof Error ? error.message : "Impossible d'ajouter cet utilisateur.");
    }
  }

  async function handleUserRoleChange(userId: number, role: UserRole) {
    setUserError("");
    setUserMessage("");

    if (!canManageUsers) {
      setUserError("Seul le super administrateur peut modifier les roles.");
      showToast("error", "Seul le super administrateur peut modifier les roles.");
      return;
    }

    try {
      const nextUsers = await repository.updateUserRole(userId, role);
      setUsers(nextUsers);
      setUserMessage("Role utilisateur mis a jour.");
      showToast("success", "Role utilisateur mis a jour.");
    } catch (error) {
      setUserError(error instanceof Error ? error.message : "Impossible de mettre a jour le role.");
      showToast("error", error instanceof Error ? error.message : "Impossible de mettre a jour le role.");
    }
  }

  async function handleRefreshUserAccess(userId: number) {
    setUserError("");
    setUserMessage("");

    if (!canManageUsers) {
      setUserError("Seul le super administrateur peut gerer les comptes.");
      showToast("error", "Seul le super administrateur peut gerer les comptes.");
      return;
    }

    try {
      const nextUsers = await repository.refreshUserAccess(userId);
      setUsers(nextUsers);
      setUserMessage("Acces utilisateur reinitialise.");
      showToast("success", "Acces utilisateur reinitialise.");
    } catch (error) {
      setUserError(error instanceof Error ? error.message : "Impossible de reinitialiser l'acces.");
      showToast("error", error instanceof Error ? error.message : "Impossible de reinitialiser l'acces.");
    }
  }

  async function handleDeleteUser(user: AppUser) {
    setUserError("");
    setUserMessage("");

    if (!canManageUsers) {
      setUserError("Seul le super administrateur peut supprimer un utilisateur.");
      showToast("error", "Seul le super administrateur peut supprimer un utilisateur.");
      return;
    }

    try {
      const nextUsers = await repository.deleteUser(user.id);
      setUsers(nextUsers);
      setUserMessage("Utilisateur supprime.");
      showToast("success", "Utilisateur supprime avec succes.");
    } catch (error) {
      setUserError(error instanceof Error ? error.message : "Impossible de supprimer cet utilisateur.");
      showToast("error", error instanceof Error ? error.message : "Impossible de supprimer cet utilisateur.");
    }
  }

  async function handleCreateBackup() {
    setUserError("");
    setUserMessage("");

    if (!window.desktopApi) {
      setUserError("La sauvegarde locale complete est disponible dans l'application desktop.");
      showToast("error", "La sauvegarde locale complete est disponible dans l'application desktop.");
      return;
    }

    try {
      const result = await repository.createBackup();
      const message = result
        ? `Sauvegarde terminee: ${result}`
        : "Sauvegarde annulee. Les sauvegardes automatiques restent conservees dans Documents.";
      setUserMessage(message);
      showToast(result ? "success" : "info", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible de creer la sauvegarde.";
      setUserError(message);
      showToast("error", message);
    }
  }

  async function handleRestoreBackup() {
    setUserError("");
    setUserMessage("");

    if (!window.desktopApi) {
      setUserError("La restauration locale complete est disponible dans l'application desktop.");
      showToast("error", "La restauration locale complete est disponible dans l'application desktop.");
      return;
    }

    try {
      const result = await repository.restoreBackup();
      if (!result) {
        const message = "Restauration annulee.";
        setUserMessage(message);
        showToast("info", message);
        return;
      }

      await loadData();
      const restoredUser = currentUser ? await repository.restoreUserSession(currentUser.id) : null;
      if (currentUser) {
        setCurrentUser(restoredUser);
        if (!restoredUser) {
          window.sessionStorage.removeItem(sessionStorageKey);
        }
      }
      const nextStatus = await repository.getSyncStatus();
      setSyncStatus(nextStatus);
      const message = `Restauration terminee: ${result}`;
      setUserMessage(message);
      showToast("success", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible de restaurer cette sauvegarde.";
      setUserError(message);
      showToast("error", message);
    }
  }

  async function handlePruneHistory() {
    setUserError("");
    setUserMessage("");

    if (!isSuperAdmin) {
      const message = "Seul le super administrateur peut nettoyer l'historique.";
      setUserError(message);
      showToast("error", message);
      return;
    }

    setHistoryCleanupBusy(true);

    try {
      const deletedCount = await repository.pruneActivityHistory(historyCleanupPreset);
      const refreshedHistory = await repository.getActivityHistory();
      setActivityHistory(refreshedHistory);

      const isFullCleanup = historyCleanupPreset === "all";
      const message =
        deletedCount > 0
          ? isFullCleanup
            ? `${deletedCount} journal(aux) d'activite ont ete supprimes.`
            : `${deletedCount} journal(aux) d'activite de plus de ${historyCleanupPreset} mois ont ete supprimes.`
          : isFullCleanup
            ? "Aucun journal d'activite a supprimer."
            : `Aucun journal d'activite de plus de ${historyCleanupPreset} mois a supprimer.`;
      setUserMessage(message);
      showToast(deletedCount > 0 ? "success" : "info", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible de nettoyer l'historique.";
      setUserError(message);
      showToast("error", message);
    } finally {
      setHistoryCleanupBusy(false);
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!passwordModalState) {
      return;
    }

    if (passwordModalState.userId !== currentUser?.id && !canManageUsers) {
      setPasswordError("Seul le super administrateur peut reinitialiser le mot de passe d'un autre utilisateur.");
      showToast("error", "Seul le super administrateur peut reinitialiser le mot de passe d'un autre utilisateur.");
      return;
    }

    setPasswordError("");

    if (!passwordDraft.newPassword.trim()) {
      setPasswordError("Saisissez le nouveau mot de passe.");
      return;
    }

    if (passwordDraft.newPassword.trim().length < 6) {
      setPasswordError("Le mot de passe doit contenir au moins 6 caracteres.");
      return;
    }

    if (passwordDraft.newPassword !== passwordDraft.confirmPassword) {
      setPasswordError("La confirmation du mot de passe ne correspond pas.");
      return;
    }

    try {
      setPasswordBusy(true);
      const nextUsers = await repository.changeUserPassword({
        userId: passwordModalState.userId,
        currentPassword: passwordModalState.requireCurrentPassword ? passwordDraft.currentPassword : undefined,
        newPassword: passwordDraft.newPassword,
      });
      setUsers(nextUsers);
      closeModal();
      showToast("success", "Mot de passe mis a jour avec succes.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible de modifier le mot de passe.";
      setPasswordError(message);
      showToast("error", message);
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleToggleUserActive(user: AppUser) {
    setUserError("");
    setUserMessage("");

    try {
      const nextUsers = await repository.setUserActive(user.id, !user.active);
      setUsers(nextUsers);
      setUserMessage(user.active ? "Compte desactive avec succes." : "Compte active avec succes.");
      showToast("success", user.active ? "Compte desactive avec succes." : "Compte active avec succes.");
    } catch (error) {
      setUserError(error instanceof Error ? error.message : "Impossible de modifier l'etat du compte.");
      showToast("error", error instanceof Error ? error.message : "Impossible de modifier l'etat du compte.");
    }
  }

  function updateSaleLine(index: number, patch: Partial<SaleItemDraft>) {
    setSaleDraft((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  }

  function addSaleLine() {
    setSaleDraft((current) => ({
      ...current,
      items: [...current.items, createSaleLine(products[0]?.id ?? 0)],
    }));
  }

  function removeSaleLine(index: number) {
    setSaleDraft((current) => {
      const nextItems = current.items.filter((_, itemIndex) => itemIndex !== index);
      return {
        ...current,
        items: nextItems,
      };
    });
  }

  function updateSaleServiceLine(index: number, patch: Partial<SaleServiceItemDraft>) {
    setSaleDraft((current) => ({
      ...current,
      serviceItems: current.serviceItems.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  }

  function addSaleServiceLine() {
    setSaleDraft((current) => ({
      ...current,
      serviceItems: [...current.serviceItems, createSaleServiceLine(services[0]?.id ?? 0)],
    }));
  }

  function removeSaleServiceLine(index: number) {
    setSaleDraft((current) => ({
      ...current,
      serviceItems: current.serviceItems.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  const salePreviewTotal = saleDraft.items.reduce((sum, line) => {
    const product = products.find((item) => item.id === line.productId);
    if (!product) {
      return sum;
    }

    const price = line.saleUnit === "pack" && hasPack(product) ? Number(product.packPrice) : product.sellingPrice;
    return sum + price * Number(line.quantity || 0);
  }, 0) + saleDraft.serviceItems.reduce((sum, line) => {
    const service = services.find((item) => item.id === line.serviceId);
    return sum + (service?.unitPrice ?? 0) * line.quantity;
  }, 0);
  const saleUnitsTotal =
    saleDraft.items.reduce((sum, line) => sum + Number(line.quantity || 0), 0) +
    saleDraft.serviceItems.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  // In units (sheets...): a ream of 100 counts for 100.
  const requestedProductQuantities = unitsRequestedByProduct(saleDraft.items, (productId) => {
    const product = products.find((item) => item.id === productId);
    return hasPack(product) ? product?.packSize : 1;
  });
  const saleHasInsufficientStock = saleDraft.items.some((line) => {
    const product = products.find((item) => item.id === line.productId);
    if (!product) {
      return false;
    }

    return (requestedProductQuantities.get(line.productId) ?? 0) > product.quantity;
  });

  const filteredProducts = products.filter((item) => {
    const query = normalizeText(productSearch);
    if (!query) return true;
    return [item.code, item.name, item.category, item.supplier].some((value) => normalizeText(value).includes(query));
  });
  const sortedFilteredProducts = [...filteredProducts].sort((left, right) => {
    const direction = productSortDirection === "asc" ? 1 : -1;

    if (productSortKey === "purchasePrice" || productSortKey === "sellingPrice" || productSortKey === "alertThreshold") {
      return (left[productSortKey] - right[productSortKey]) * direction;
    }

    return String(left[productSortKey]).localeCompare(String(right[productSortKey]), "fr", { sensitivity: "base" }) * direction;
  });
  const productCategoriesCount = new Set(filteredProducts.map((item) => item.category)).size;
  const lowStockProductsCount = filteredProducts.filter((item) => item.quantity <= item.alertThreshold).length;
  const totalProductStockValue = filteredProducts.reduce((sum, item) => sum + item.quantity * item.purchasePrice, 0);
  const filteredServices = services.filter((item) => {
    const query = normalizeText(serviceSearch);
    if (!query) return true;
    return [item.name, item.category, item.description, item.active ? "actif" : "inactif"].some((value) =>
      normalizeText(String(value)).includes(query)
    );
  });
  const activeServicesCount = filteredServices.filter((item) => item.active).length;
  const serviceCategoriesCount = new Set(filteredServices.map((item) => item.category)).size;
  const replenishedProductNames = new Set(
    supplyHistory
      .filter((entry) => entry.movementType === "reapprovisionnement")
      .map((entry) => normalizeText(entry.product))
  );
  const allReplenishmentProducts = products.filter((item) => replenishedProductNames.has(normalizeText(item.name)));
  const replenishmentProducts = filteredProducts.filter((item) => replenishedProductNames.has(normalizeText(item.name)));

  const cybercafeReportRangeStart = parseSaleDate(cybercafeReportStart);
  const cybercafeReportRangeEnd = parseSaleDate(cybercafeReportEnd);
  const filteredCybercafeSales = cybercafeSales.filter((sale) => {
    const date = parseSaleDate(sale.date);
    if (!date) return false;
    return (!cybercafeReportRangeStart || date >= startOfDay(cybercafeReportRangeStart))
      && (!cybercafeReportRangeEnd || date <= endOfDay(cybercafeReportRangeEnd));
  });
  const filteredMikhmonSales = mikhmonSales.filter((ticket) => {
    const date = parseSaleDate(ticket.date);
    if (!date) return false;
    return (!cybercafeReportRangeStart || date >= startOfDay(cybercafeReportRangeStart))
      && (!cybercafeReportRangeEnd || date <= endOfDay(cybercafeReportRangeEnd));
  });
  const cybercafeDailyComparison = (() => {
    const days = new Map<string, { cash: number; mikhmon: number }>();
    filteredCybercafeSales.forEach((sale) => {
      const date = parseSaleDate(sale.date);
      if (!date) return;
      const key = toInputDateValue(date);
      const current = days.get(key) ?? { cash: 0, mikhmon: 0 };
      current.cash += sale.amount;
      days.set(key, current);
    });
    filteredMikhmonSales.forEach((sale) => {
      const current = days.get(sale.date) ?? { cash: 0, mikhmon: 0 };
      current.mikhmon += sale.amount;
      days.set(sale.date, current);
    });
    return [...days.entries()].map(([date, totals]) => ({ date, ...totals, difference: totals.mikhmon - totals.cash })).sort((left, right) => right.date.localeCompare(left.date));
  })();
  const cybercafeAnalysis = (() => {
    const byDay = new Map<string, number>();
    const byProfile = new Map<string, { tickets: number; amount: number }>();
    const byHour = new Map<number, number>();

    filteredMikhmonSales.forEach((ticket) => {
      byDay.set(ticket.date, (byDay.get(ticket.date) ?? 0) + ticket.amount);
      const profile = ticket.profile.trim() || "Sans forfait";
      const currentProfile = byProfile.get(profile) ?? { tickets: 0, amount: 0 };
      currentProfile.tickets += 1;
      currentProfile.amount += ticket.amount;
      byProfile.set(profile, currentProfile);
      const hour = Number(ticket.time.slice(0, 2));
      if (Number.isInteger(hour) && hour >= 0 && hour <= 23) byHour.set(hour, (byHour.get(hour) ?? 0) + 1);
    });

    const daily = [...byDay.entries()].map(([date, amount]) => ({ date, amount })).sort((left, right) => left.date.localeCompare(right.date));
    const profiles = [...byProfile.entries()]
      .map(([name, totals]) => ({ name, ...totals }))
      .sort((left, right) => right.amount - left.amount);
    const hours = [...byHour.entries()].map(([hour, tickets]) => ({ hour, tickets })).sort((left, right) => left.hour - right.hour);
    const total = filteredMikhmonSales.reduce((sum, ticket) => sum + ticket.amount, 0);
    return {
      daily,
      profiles,
      hours,
      total,
      maxDaily: Math.max(...daily.map((item) => item.amount), 0),
      maxHourly: Math.max(...hours.map((item) => item.tickets), 0),
      averageDaily: daily.length ? total / daily.length : 0,
      minimumDay: daily.length ? daily.reduce((lowest, item) => item.amount < lowest.amount ? item : lowest) : null,
      maximumDay: daily.length ? daily.reduce((highest, item) => item.amount > highest.amount ? item : highest) : null,
    };
  })();
  const cybercafeProfileColors = ["#1d8dee", "#ff5f86", "#ffbd4a", "#31b7a8", "#7667d8", "#4d86c9"];
  const cybercafeProfileGradient = cybercafeAnalysis.profiles.reduce<{ segments: string[]; offset: number }>((gradient, profile, index) => {
    const percentage = cybercafeAnalysis.total ? (profile.amount / cybercafeAnalysis.total) * 100 : 0;
    const color = cybercafeProfileColors[index % cybercafeProfileColors.length];
    gradient.segments.push(`${color} ${gradient.offset}% ${gradient.offset + percentage}%`);
    gradient.offset += percentage;
    return gradient;
  }, { segments: [], offset: 0 }).segments.join(", ");
  const cybercafeCashTotal = filteredCybercafeSales.reduce((sum, item) => sum + item.amount, 0);
  const cybercafeDifference = cybercafeAnalysis.total - cybercafeCashTotal;
  const cybercafeConclusion = filteredMikhmonSales.length === 0
    ? "Importez un rapport Mikhmon pour obtenir l'analyse des forfaits, des heures et des ventes quotidiennes."
    : cybercafeDifference === 0
      ? "Les ventes analysees dans Mikhmon correspondent exactement au total declare en caisse."
      : cybercafeDifference > 0
        ? `Mikhmon indique ${formatCurrency(cybercafeDifference)} de plus que la caisse declaree. Verifiez les encaissements de la periode et les tickets non payes.`
        : `La caisse declaree depasse les tickets Mikhmon de ${formatCurrency(Math.abs(cybercafeDifference))}. Verifiez les dates importees ou les recettes hors ticket.`;

  const salesPeriodToday = startOfDay(new Date());
  let salesPeriodRangeStart: Date | null = null;
  let salesPeriodRangeEnd: Date | null = null;

  if (salesPeriodPreset === "today") {
    salesPeriodRangeStart = salesPeriodToday;
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "7d") {
    salesPeriodRangeStart = addDays(salesPeriodToday, -6);
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "30d") {
    salesPeriodRangeStart = addDays(salesPeriodToday, -29);
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "90d") {
    salesPeriodRangeStart = addDays(salesPeriodToday, -89);
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "month") {
    salesPeriodRangeStart = startOfMonth(salesPeriodToday);
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "year") {
    salesPeriodRangeStart = startOfYear(salesPeriodToday);
    salesPeriodRangeEnd = endOfDay(salesPeriodToday);
  } else if (salesPeriodPreset === "custom") {
    const customStart = parseSaleDate(salesPeriodStart);
    const customEnd = parseSaleDate(salesPeriodEnd);
    salesPeriodRangeStart = customStart ? startOfDay(customStart) : null;
    salesPeriodRangeEnd = customEnd ? endOfDay(customEnd) : null;
  }

  if (salesPeriodRangeStart && salesPeriodRangeEnd && salesPeriodRangeStart.getTime() > salesPeriodRangeEnd.getTime()) {
    const swappedStart = startOfDay(salesPeriodRangeEnd);
    salesPeriodRangeEnd = endOfDay(salesPeriodRangeStart);
    salesPeriodRangeStart = swappedStart;
  }

  const filteredSales = sales.filter((item) => {
    const query = normalizeText(saleSearch);
    const matchesQuery =
      !query ||
      [item.reference, item.clientName, item.itemsSummary ?? "", item.paymentMethod, item.date, item.status].some((value) =>
        normalizeText(String(value)).includes(query)
      );

    const saleDate = parseSaleDate(item.date);
    const matchesPeriod =
      !salesPeriodRangeStart ||
      !salesPeriodRangeEnd ||
      (saleDate !== null &&
        saleDate.getTime() >= salesPeriodRangeStart.getTime() &&
        saleDate.getTime() <= salesPeriodRangeEnd.getTime());

    return matchesQuery && matchesPeriod;
  });
  // Cybercafe cash entries are shown in the sales list too, with the same search and period.
  const salesTabCybercafeEntries = cybercafeSales.filter((entry) => {
    const query = normalizeText(saleSearch);
    const matchesQuery =
      !query ||
      ["Cybercafe", describeCybercafeEntry(entry), entry.paymentMethod, entry.date, entry.userName].some((value) =>
        normalizeText(String(value)).includes(query)
      );
    const entryDate = parseSaleDate(entry.date);
    const matchesPeriod =
      !salesPeriodRangeStart ||
      !salesPeriodRangeEnd ||
      (entryDate !== null &&
        entryDate.getTime() >= salesPeriodRangeStart.getTime() &&
        entryDate.getTime() <= salesPeriodRangeEnd.getTime());
    return matchesQuery && matchesPeriod;
  });
  const salesTabCybercafeAmount = salesTabCybercafeEntries.reduce((sum, entry) => sum + entry.amount, 0);
  // Newest day first; on the same day, invoices keep their order and the cybercafe entries come after.
  const salesTabRows: Array<{ kind: "sale"; sale: SaleRecord } | { kind: "cybercafe"; entry: CybercafeSale }> = [
    ...filteredSales.map((sale) => ({ kind: "sale" as const, sale })),
    ...salesTabCybercafeEntries.map((entry) => ({ kind: "cybercafe" as const, entry })),
  ].sort((left, right) => {
    const leftDay = parseSaleDate(left.kind === "sale" ? left.sale.date : left.entry.date)?.getTime() ?? 0;
    const rightDay = parseSaleDate(right.kind === "sale" ? right.sale.date : right.entry.date)?.getTime() ?? 0;
    return rightDay - leftDay;
  });
  const totalSalesAmount = filteredSales.reduce((sum, sale) => sum + sale.amount, 0) + salesTabCybercafeAmount;
  const totalSalesLines = filteredSales.reduce((sum, sale) => sum + sale.itemsCount, 0) + salesTabCybercafeEntries.length;
  const totalCounterSales = filteredSales.filter((sale) => sale.clientName === "Client comptoir").length;
  const salesPeriodExpensesTotal = expenses
    .filter((item) => {
      if (!salesPeriodRangeStart || !salesPeriodRangeEnd) {
        return true;
      }

      const expenseDate = parseSaleDate(item.date);
      return (
        expenseDate !== null &&
        expenseDate.getTime() >= salesPeriodRangeStart.getTime() &&
        expenseDate.getTime() <= salesPeriodRangeEnd.getTime()
      );
    })
    .reduce((sum, item) => sum + item.amount, 0);
  const isInSalesPeriod = (value: string) => {
    if (!salesPeriodRangeStart || !salesPeriodRangeEnd) return true;
    const day = parseSaleDate(value);
    return day !== null && day.getTime() >= salesPeriodRangeStart.getTime() && day.getTime() <= salesPeriodRangeEnd.getTime();
  };
  // Money really received in the period: paid at the sale + cybercafe cash + debt repayments received in the period.
  const salesPeriodCollected = roundMoney(
    filteredSales.reduce((sum, sale) => sum + paidAtSale(sale), 0) +
      salesTabCybercafeAmount +
      debtPayments.filter((payment) => isInSalesPeriod(payment.paidOn)).reduce((sum, payment) => sum + payment.amount, 0)
  );
  const salesPeriodUnpaid = roundMoney(filteredSales.reduce((sum, sale) => sum + sale.balanceDue, 0));
  const salesPeriodNetAmount = salesPeriodCollected - salesPeriodExpensesTotal;

  const salesTrendToday = startOfDay(new Date());
  let salesTrendRangeStart = addDays(salesTrendToday, -29);
  let salesTrendRangeEnd = endOfDay(salesTrendToday);

  if (salesTrendPreset === "7d") {
    salesTrendRangeStart = addDays(salesTrendToday, -6);
  } else if (salesTrendPreset === "30d") {
    salesTrendRangeStart = addDays(salesTrendToday, -29);
  } else if (salesTrendPreset === "90d") {
    salesTrendRangeStart = addDays(salesTrendToday, -89);
  } else if (salesTrendPreset === "month") {
    salesTrendRangeStart = startOfMonth(salesTrendToday);
  } else if (salesTrendPreset === "year") {
    salesTrendRangeStart = startOfYear(salesTrendToday);
  } else {
    const customStart = parseSaleDate(salesTrendStart);
    const customEnd = parseSaleDate(salesTrendEnd);
    salesTrendRangeStart = customStart ? startOfDay(customStart) : addDays(salesTrendToday, -29);
    salesTrendRangeEnd = customEnd ? endOfDay(customEnd) : endOfDay(salesTrendToday);
  }

  if (salesTrendRangeStart.getTime() > salesTrendRangeEnd.getTime()) {
    const swappedStart = startOfDay(salesTrendRangeEnd);
    salesTrendRangeEnd = endOfDay(salesTrendRangeStart);
    salesTrendRangeStart = swappedStart;
  }

  const salesTrendGroups = new Map<string, SalesTrendPoint>();
  for (const sale of sales) {
    const saleDate = parseSaleDate(sale.date);
    if (!saleDate) {
      continue;
    }

    const saleTime = saleDate.getTime();
    if (saleTime < salesTrendRangeStart.getTime() || saleTime > salesTrendRangeEnd.getTime()) {
      continue;
    }

    let bucketStart = startOfDay(saleDate);
    if (salesTrendGrouping === "week") {
      bucketStart = startOfWeek(saleDate);
    } else if (salesTrendGrouping === "month") {
      bucketStart = startOfMonth(saleDate);
    } else if (salesTrendGrouping === "year") {
      bucketStart = startOfYear(saleDate);
    }

    const key = `${salesTrendGrouping}-${toInputDateValue(bucketStart)}`;
    const existing = salesTrendGroups.get(key);
    if (existing) {
      existing.amount += sale.amount;
      existing.count += 1;
    } else {
      salesTrendGroups.set(key, {
        key,
        label: getTrendLabel(bucketStart, salesTrendGrouping),
        amount: sale.amount,
        count: 1,
        start: bucketStart,
      });
    }
  }

  const salesTrendData = Array.from(salesTrendGroups.values()).sort((left, right) => left.start.getTime() - right.start.getTime());
  const salesTrendMaxAmount = salesTrendData.reduce((max, item) => Math.max(max, item.amount), 0);
  const salesTrendTotalAmount = salesTrendData.reduce((sum, item) => sum + item.amount, 0);
  const salesTrendSalesCount = salesTrendData.reduce((sum, item) => sum + item.count, 0);
  const salesTrendAverageTicket = salesTrendSalesCount > 0 ? salesTrendTotalAmount / salesTrendSalesCount : 0;
  const salesTrendPeak = salesTrendData.reduce<SalesTrendPoint | null>(
    (current, item) => (!current || item.amount > current.amount ? item : current),
    null
  );
  const monthlyComparisonData: MonthlyComparisonPoint[] = Array.from({ length: 6 }, (_, index) => {
    const monthDate = new Date(salesTrendToday.getFullYear(), salesTrendToday.getMonth() - (5 - index), 1);
    return {
      key: `${monthDate.getFullYear()}-${monthDate.getMonth() + 1}`,
      label: monthDate.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" }),
      salesAmount: 0,
      expensesAmount: 0,
    };
  });
  const monthlyComparisonMap = new Map(monthlyComparisonData.map((item) => [item.key, item]));

  for (const sale of sales) {
    const saleDate = parseSaleDate(sale.date);
    if (!saleDate) {
      continue;
    }

    const key = `${saleDate.getFullYear()}-${saleDate.getMonth() + 1}`;
    const bucket = monthlyComparisonMap.get(key);
    if (bucket) {
      bucket.salesAmount += sale.amount;
    }
  }

  for (const expense of expenses) {
    const expenseDate = parseSaleDate(expense.date);
    if (!expenseDate) {
      continue;
    }

    const key = `${expenseDate.getFullYear()}-${expenseDate.getMonth() + 1}`;
    const bucket = monthlyComparisonMap.get(key);
    if (bucket) {
      bucket.expensesAmount += expense.amount;
    }
  }

  const monthlyComparisonMax = monthlyComparisonData.reduce(
    (max, item) => Math.max(max, item.salesAmount, item.expensesAmount),
    0
  );
  const topClients = Array.from(
    sales.reduce((map, sale) => {
      const current = map.get(sale.clientName) ?? { clientName: sale.clientName, amount: 0, count: 0 };
      current.amount += sale.amount;
      current.count += 1;
      map.set(sale.clientName, current);
      return map;
    }, new Map<string, { clientName: string; amount: number; count: number }>())
  )
    .map(([, value]) => value)
    .sort((left, right) => right.amount - left.amount)
    .slice(0, 5);
  const topClientsMaxAmount = topClients.reduce((max, item) => Math.max(max, item.amount), 0);

  const dashboardSalesToday = startOfDay(new Date());
  let dashboardSalesRangeStart: Date | null = null;
  let dashboardSalesRangeEnd: Date | null = null;

  if (dashboardSalesPreset === "today") {
    dashboardSalesRangeStart = dashboardSalesToday;
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "7d") {
    dashboardSalesRangeStart = addDays(dashboardSalesToday, -6);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "30d") {
    dashboardSalesRangeStart = addDays(dashboardSalesToday, -29);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "90d") {
    dashboardSalesRangeStart = addDays(dashboardSalesToday, -89);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "month") {
    dashboardSalesRangeStart = startOfMonth(dashboardSalesToday);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "year") {
    dashboardSalesRangeStart = startOfYear(dashboardSalesToday);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesToday);
  } else if (dashboardSalesPreset === "custom") {
    const customStart = parseSaleDate(dashboardSalesStart);
    const customEnd = parseSaleDate(dashboardSalesEnd);
    dashboardSalesRangeStart = customStart ? startOfDay(customStart) : null;
    dashboardSalesRangeEnd = customEnd ? endOfDay(customEnd) : null;
  }

  if (dashboardSalesRangeStart && dashboardSalesRangeEnd && dashboardSalesRangeStart.getTime() > dashboardSalesRangeEnd.getTime()) {
    const swappedStart = startOfDay(dashboardSalesRangeEnd);
    dashboardSalesRangeEnd = endOfDay(dashboardSalesRangeStart);
    dashboardSalesRangeStart = swappedStart;
  }

  const dashboardFilteredSales = sales.filter((sale) => {
    if (!dashboardSalesRangeStart || !dashboardSalesRangeEnd) {
      return true;
    }

    const saleDate = parseSaleDate(sale.date);
    return (
      saleDate !== null &&
      saleDate.getTime() >= dashboardSalesRangeStart.getTime() &&
      saleDate.getTime() <= dashboardSalesRangeEnd.getTime()
    );
  });
  const dashboardFilteredSalesAmount = dashboardFilteredSales.reduce((sum, sale) => sum + sale.amount, 0);
  // Read from the initial stock table: the supply history only holds the last 100 movements.
  const initialStockByProduct = new Map(initialStocks.map((item) => [item.productId, item.quantity]));
  const stockRows = currentStock.map((item) => {
    const product = products.find((entry) => entry.id === item.productId);
    const initialStock = initialStockByProduct.get(item.productId) ?? 0;
    const replenishments = supplyHistory
      .filter((entry) => entry.product === item.productName && entry.movementType === "reapprovisionnement")
      .reduce((sum, entry) => sum + entry.quantity, 0);
    const salesUnits = supplyHistory
      .filter((entry) => entry.product === item.productName && entry.movementType === "vente")
      .reduce((sum, entry) => sum + entry.quantity, 0);
    const status =
      item.currentStock <= 0 ? "Rupture" : item.currentStock <= item.alertThreshold ? "Stock faible" : "OK";

    return {
      ...item,
      category: product?.category ?? "General",
      initialStock,
      replenishments,
      salesUnits,
      averagePurchasePrice: product?.purchasePrice ?? 0,
      sellingPrice: product?.sellingPrice ?? 0,
      stockValue: item.currentStock * (product?.purchasePrice ?? 0),
      potentialRevenue: item.currentStock * (product?.sellingPrice ?? 0),
      potentialMargin: item.currentStock * ((product?.sellingPrice ?? 0) - (product?.purchasePrice ?? 0)),
      unit: product?.unit ?? "piece",
      status,
    };
  });

  const stockCategories = ["Tous", ...new Set(stockRows.map((item) => item.category))];
  const filteredStockRows = stockRows.filter((item) => {
    const query = normalizeText(stockSearch);
    const matchesQuery =
      !query ||
      [item.productName, item.category, item.unit, item.status].some((value) => normalizeText(String(value)).includes(query));
    const matchesCategory = stockCategoryFilter === "Tous" || item.category === stockCategoryFilter;
    const matchesStatus = stockStatusFilter === "Tous" || item.status === stockStatusFilter;
    return matchesQuery && matchesCategory && matchesStatus;
  });
  const stockLowCount = filteredStockRows.filter((item) => item.currentStock > 0 && item.currentStock <= item.alertThreshold).length;
  const stockZeroCount = filteredStockRows.filter((item) => item.currentStock <= 0).length;
  const stockHealthyCount = filteredStockRows.filter((item) => item.currentStock > item.alertThreshold).length;
  const stockUnitsTotal = filteredStockRows.reduce((sum, item) => sum + item.currentStock, 0);
  const stockValueTotal = filteredStockRows.reduce((sum, item) => sum + item.stockValue, 0);
  const stockPotentialRevenueTotal = filteredStockRows.reduce((sum, item) => sum + item.potentialRevenue, 0);
  const stockPotentialMarginTotal = filteredStockRows.reduce((sum, item) => sum + item.potentialMargin, 0);
  const stockLaborCostPerUnit = stockUnitsTotal > 0 ? stockWeeklyLaborCost / stockUnitsTotal : 0;
  const stockNetPotentialProfitTotal = filteredStockRows.reduce(
    (sum, item) =>
      sum + item.currentStock * (item.sellingPrice - item.averagePurchasePrice - stockLaborCostPerUnit),
    0
  );
  const replenishmentSpendTotal = supplyHistory
    .filter((entry) => entry.movementType === "reapprovisionnement")
    .reduce((sum, entry) => sum + entry.amount, 0);

  function handleExportStockCsv() {
    const rows = [
      [
        "Produit",
        "Categorie",
        "Stock initial",
        "Reappro.",
        "Ventes",
        "Stock actuel",
        ...(isSuperAdmin ? ["P.A. moyen", "Valeur du stock"] : []),
        ...(isSuperAdmin ? ["Benefice net estime"] : []),
        "Unite",
        "Seuil",
        "Statut",
      ].join(";"),
      ...filteredStockRows.map((item) =>
        [
          item.productName,
          item.category,
          item.initialStock,
          item.replenishments,
          item.salesUnits,
          item.currentStock,
          ...(isSuperAdmin ? [item.averagePurchasePrice.toFixed(2), item.stockValue.toFixed(2)] : []),
          ...(isSuperAdmin
            ? [
                (
                  item.currentStock *
                  (item.sellingPrice - item.averagePurchasePrice - stockLaborCostPerUnit)
                ).toFixed(2),
              ]
            : []),
          item.unit,
          item.alertThreshold,
          item.status,
        ].join(";")
      ),
    ].join("\n");

    downloadCsv("stock-actuel.csv", rows);
    showToast("success", "Export CSV du stock genere.");
  }

  async function handleExportReplenishmentTemplate() {
    try {
      if (window.desktopApi) {
        const result = await repository.exportReplenishmentTemplateCsv();
        showToast(result ? "success" : "info", result ? `Modele exporte: ${result}` : "Export du modele annule.");
        return;
      }

      downloadCsv("modele-approvisionnement.csv", buildReplenishmentTemplateCsvContent());
      showToast("success", "Modele CSV compatible Excel genere.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'exporter le modele.");
    }
  }

  async function handleExportReplenishmentHistory() {
    try {
      const result = await repository.exportReplenishmentHistoryCsv();
      showToast(result ? "success" : "info", result ? `Export genere: ${result}` : "Export annule.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'exporter les approvisionnements.");
    }
  }

  async function handleImportReplenishmentCsv() {
    if (!canCreateInventory) {
      showAccessDenied("Votre profil ne permet pas d'importer des approvisionnements.");
      return;
    }

    try {
      const result = await repository.importReplenishmentCsv();
      if (!result) {
        showToast("info", "Import annule.");
        return;
      }

      await loadData();
      const message =
        result.errors.length > 0
          ? `Import termine: ${result.imported} ligne(s) importee(s), ${result.skipped} ignoree(s).`
          : `Import termine: ${result.imported} ligne(s) importee(s).`;
      showToast(result.imported > 0 ? "success" : "info", message);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'importer le fichier.");
    }
  }

  async function handleAdvanceInvoiceSeries() {
    if (!canManageInventoryCycles) {
      showAccessDenied("Seul le super administrateur peut demarrer une nouvelle serie de factures.");
      return;
    }

    const nextInfo = await repository.advanceInvoiceSeries();
    setInvoiceSeriesInfo(nextInfo);
    await loadData();
    showToast("success", `La numerotation passe maintenant en serie ${nextInfo.seriesLabel}${nextInfo.yearCode}.`);
  }

  async function handleSaveDeviceCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isSuperAdmin) {
      showAccessDenied("Seul le super administrateur peut definir le code de ce poste.");
      return;
    }

    try {
      const nextInfo = await repository.setDeviceCode(deviceCodeDraft);
      setInvoiceSeriesInfo(nextInfo);
      setDeviceCodeDraft("");
      showToast("success", `Ce poste utilise maintenant le code ${nextInfo.deviceCode}. Prochaine facture : ${nextInfo.nextReference}.`);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'enregistrer le code poste.");
    }
  }

  async function handleResetInventoryCycle() {
    if (!canManageInventoryCycles) {
      showAccessDenied("Seul le super administrateur peut reinitialiser l'inventaire et demarrer un nouveau cycle.");
      return;
    }

    await repository.resetInventoryCycle();
    await loadData();
    showToast("success", "Le stock a ete reinitialise pour un nouveau cycle d'inventaire.");
  }

  function reportInternetReachable(reachable: boolean) {
    internetDownRef.current = !reachable;
    void window.desktopApi?.setInternetReachable?.(reachable).catch(() => undefined);
  }

  async function handleSyncNow() {
    if (syncInFlightRef.current) {
      return;
    }

    try {
      syncInFlightRef.current = true;
      setSyncBusy(true);
      const nextStatus = await repository.syncDesktopToCloud();
      reportInternetReachable(true);
      lastAutoSyncErrorRef.current = "";
      setSyncStatus(nextStatus);
      setSyncSelectionState(null);
      // Changes made on the other devices are now on this PC: refresh the screens.
      await loadData();
      showToast("success", "Synchronisation terminee : les changements des autres postes sont recuperes et ceux de ce poste envoyes.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Synchronisation impossible.";
      if (isNetworkErrorMessage(message)) {
        reportInternetReachable(false);
      }
      // A partial sync may still have brought data: refresh anyway.
      await loadData().catch(() => undefined);
      showToast("error", message);
    } finally {
      syncInFlightRef.current = false;
      setSyncBusy(false);
    }
  }

  /**
   * Sends this PC's waiting changes without a click: when the Internet comes back, at login,
   * and every 30 seconds while something is waiting. Silent when there is no Internet.
   */
  async function runAutoSync(trigger: "startup" | "online" | "interval") {
    if (!window.desktopApi || !repository.hasSupabaseConfig || !currentUser || syncInFlightRef.current) {
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      reportInternetReachable(false);
      return;
    }
    // After a failure, wait before trying again (the Internet coming back retries at once).
    if (trigger === "interval" && Date.now() < autoSyncRetryAtRef.current) {
      return;
    }

    let pending = 0;
    try {
      pending = (await repository.getSyncStatus()).pendingChanges;
    } catch {
      return;
    }
    // Nothing waiting: only check whether the Internet is back, so new operations are no longer marked offline.
    if (pending === 0 && trigger === "interval" && !internetDownRef.current) {
      return;
    }

    try {
      syncInFlightRef.current = true;
      setSyncBusy(true);
      const nextStatus = await repository.syncDesktopToCloud();
      reportInternetReachable(true);
      autoSyncRetryAtRef.current = 0;
      lastAutoSyncErrorRef.current = "";
      setSyncStatus(nextStatus);
      await loadData();
      if (pending > 0) {
        showToast("success", `Envoi automatique termine : ${pending} changement(s) de ce poste envoye(s).`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Synchronisation impossible.";
      if (isNetworkErrorMessage(message)) {
        reportInternetReachable(false);
        autoSyncRetryAtRef.current = Date.now() + 60_000;
      } else {
        autoSyncRetryAtRef.current = Date.now() + 5 * 60_000;
        // Show a data or account problem once, not every few minutes.
        if (lastAutoSyncErrorRef.current !== message) {
          lastAutoSyncErrorRef.current = message;
          showToast("error", `Envoi automatique impossible : ${message}`);
        }
        await loadData().catch(() => undefined);
      }
    } finally {
      syncInFlightRef.current = false;
      setSyncBusy(false);
    }
  }
  autoSyncRef.current = runAutoSync;

  function handlePrintExpenseReport() {
    const documentHtml = getExpenseReportDocumentHtml();
    if (!documentHtml) {
      return;
    }

    const popup = window.open("", "_blank", "width=1180,height=900");
    if (!popup) {
      showToast("error", "Impossible d'ouvrir la fenetre d'impression. Autorisez les popups puis reessayez.");
      return;
    }

    popup.document.open();
    popup.document.write(documentHtml);
    popup.document.close();
  }

  function getExpenseReportDocumentHtml() {
    if (!expenseReport) {
      return null;
    }

    const absoluteLogoSrc = new URL(brandLogo, window.location.href).href;
    return buildExpenseReportPrintHtml({
      logoSrc: absoluteLogoSrc,
      generatedAt: expenseReportGeneratedAt,
      generatedBy: currentUser?.fullName ?? "Utilisateur",
      periodLabel: expenseReport.periodLabel,
      totalSalesAmount: expenseReport.totalSalesAmount,
      totalExpensesAmount: expenseReport.totalExpensesAmount,
      collectedAmount: expenseReport.collectedAmount,
      periodUnpaidAmount: expenseReport.periodUnpaidAmount,
      outstandingDebtTotal: expenseReport.outstandingDebtTotal,
      overdueDebtTotal: expenseReport.overdueDebtTotal,
      overdueDebtCount: expenseReport.overdueDebtCount,
      debtLines: expenseReport.debtLines,
      netBalance: expenseReport.netBalance,
      conclusion: expenseReport.conclusion,
      conclusionTone: expenseReport.conclusionTone,
      topProductLabel: expenseReportTopProduct ? expenseReportTopProduct.productName : "Aucun produit",
      topProductMeta: expenseReportTopProduct
        ? `${expenseReportTopProduct.quantity} unite(s) - ${formatCurrency(expenseReportTopProduct.amount)}`
        : "Aucune vente detaillee",
      topCategoryLabel: expenseReportTopCategory ? expenseReportTopCategory.category : "Aucun service",
      topCategoryMeta: expenseReportTopCategory
        ? `${expenseReportTopCategory.quantity} unite(s) - ${formatCurrency(expenseReportTopCategory.amount)}`
        : "Aucune repartition disponible",
      expensesCount: expenseReport.expenseCount,
      expensesAverageLabel:
        expenseReport.expenseCount > 0
          ? `Depense moyenne: ${formatCurrency(expenseReport.totalExpensesAmount / expenseReport.expenseCount)}`
          : "Aucune depense enregistree",
      insights: expenseReport.insights,
      productLines: expenseReport.productLines,
      serviceLines: expenseReport.serviceLines,
      expenses: expenseReport.expenseItems,
    });
  }

  async function handleExportExpenseReportPdf() {
    const documentHtml = getExpenseReportDocumentHtml();
    if (!documentHtml) {
      return;
    }

    if (!window.desktopApi) {
      showToast("info", "L'export PDF fidele du rapport est disponible dans l'application desktop.");
      return;
    }

    const safeDate = new Date().toISOString().slice(0, 10);

    try {
      const result = await repository.exportExpenseReportPdf(documentHtml, `rapport-financier-${safeDate}`);
      const message = result ? `Rapport PDF exporte: ${result}` : "Export PDF annule ou impossible.";
      showToast(result ? "success" : "info", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible d'exporter ce rapport en PDF.";
      showToast("error", message);
    }
  }

  function handleSyncButtonClick() {
    if (!ensureSyncReady()) {
      return;
    }

    void handleSyncNow();
  }

  function ensureSyncReady() {
    if (!window.desktopApi) {
      showToast("error", "La synchronisation locale vers Supabase est reservee a l'application desktop.");
      return false;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      showToast("info", "Mode hors ligne actif. Vous pouvez continuer a travailler localement puis synchroniser des que la connexion revient.");
      return false;
    }

    if (!repository.hasSupabaseConfig) {
      showToast("error", "Supabase n'est pas configure sur cette version de l'application. Ajoutez la configuration puis regenerez l'executable.");
      return false;
    }

    return true;
  }

  async function handleOpenPendingSyncSelector() {
    if (!ensureSyncReady()) {
      return;
    }

    try {
      const overview = await repository.getPendingSyncOverview();
      if (overview.buckets.length === 0) {
        showToast("info", "Aucun changement local en attente pour le moment.");
        return;
      }

      setSyncSelectionState({
        buckets: overview.buckets,
      });
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible de charger les changements en attente.");
    }
  }

  const filteredUsers = users.filter((item) => {
    const query = normalizeText(userSearch);
    if (!query) return true;
    return [item.fullName, item.username, item.email, item.role].some((value) => normalizeText(value).includes(query));
  });
  const filteredExpenses = expenses.filter((item) => {
    const query = normalizeText(expenseSearch);
    if (!query) return true;
    return [item.detail, item.nature, item.requestedBy, item.approvedBy, item.purpose, item.date, String(item.amount)].some((value) =>
      normalizeText(String(value)).includes(query)
    );
  });
  const expensesTotal = filteredExpenses.reduce((sum, item) => sum + item.amount, 0);
  const adminUsersCount = filteredUsers.filter((item) => item.role !== "Employe").length;
  const activeUsersCount = filteredUsers.filter((item) => item.active).length;

  const filteredHistory = activityHistory.filter((item) => {
    if (historyVisibilityPreset !== "all" && item.timestamp) {
      const cutoff =
        historyVisibilityPreset === "3m"
          ? subtractMonths(new Date(), 3)
          : historyVisibilityPreset === "6m"
            ? subtractMonths(new Date(), 6)
            : subtractMonths(new Date(), 12);

      if (new Date(item.timestamp) < cutoff) {
        return false;
      }
    }

    const query = normalizeText(historySearch);
    if (!query) return true;
    return [item.action, item.target, item.details, item.user, item.date, item.offline ? "hors ligne" : ""].some((value) =>
      normalizeText(String(value)).includes(query)
    );
  });
  const formattedHistory = filteredHistory.map((entry) => ({
    ...entry,
    formattedAction: formatHistoryAction(entry),
    formattedDetails: formatHistoryDetails(entry),
  }));
  const replenishmentHistoryEntries = supplyHistory.filter((item) => item.movementType === "reapprovisionnement");
  const filteredReplenishmentHistory = replenishmentHistoryEntries.filter((item) => {
    const query = normalizeText(supplyHistorySearch);
    if (!query) return true;
    return [item.product, item.supplier, item.date, String(item.quantity), String(item.amount)].some((value) =>
      normalizeText(String(value)).includes(query)
    );
  });
  const replenishmentHistoryUnits = filteredReplenishmentHistory.reduce((sum, item) => sum + item.quantity, 0);
  const replenishmentHistoryAmount = filteredReplenishmentHistory.reduce((sum, item) => sum + item.amount, 0);
  const dashboardLowStockCount = currentStock.filter((item) => item.currentStock <= item.alertThreshold).length;
  // Products in rupture or low stock that no open order covers yet.
  const pendingOrderUnits = pendingUnitsByProduct(purchaseOrders);
  const productsToOrderCount = products.filter(
    (product) => product.quantity <= product.alertThreshold && suggestOrderQuantity(product, pendingOrderUnits.get(product.id) ?? 0).quantity > 0
  ).length;
  const dashboardCounterSalesCount = sales.filter((sale) => sale.clientName === "Client comptoir").length;
  const expenseReportTopProduct = expenseReport?.productLines[0] ?? null;
  const expenseReportTopCategory = expenseReport?.serviceLines[0] ?? null;
  const expenseReportGeneratedAt = new Date().toLocaleString("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  if (loading && users.length === 0) {
    return (
      <div className="login-shell">
        <div className="login-panel loading-panel">
          <div className="login-brand-mark loading-brand-mark">
            <img className="login-logo" src={brandLogoCropped} alt={`Logo ${COMPANY_NAME}`} />
          </div>
          <p className="login-kicker">Ouverture en cours</p>
          <h1>Gestion {COMPANY_NAME}</h1>
          <p className="login-copy">Preparation de votre espace de travail...</p>
          {startupIssue ? <p className="error-text startup-error">{startupIssue}</p> : null}
        </div>
      </div>
    );
  }

  if (!currentUser) {
    const activeAccounts = users.filter((item) => item.active);

    return (
      <div className="login-shell">
        <article className="login-panel login-panel-standalone">
          <div className="login-brand-mark login-brand-banner">
            <img className="login-logo" src={brandLogoCropped} alt={`Logo ${COMPANY_NAME}`} />
          </div>
          <div className="login-panel-header">
            <h1 className="login-title">{COMPANY_NAME.toUpperCase()}</h1>
            <p className="login-subtitle">Gestion des stocks</p>
          </div>

          <div className="login-panel-header login-panel-section">
            <h2>{passwordRecoveryMode ? "Recuperer mon acces" : "Connexion"}</h2>
            <p>{passwordRecoveryMode ? "Reinitialisez votre mot de passe de maniere securisee." : "Connectez-vous pour acceder a votre espace de travail."}</p>
          </div>

          {passwordRecoveryMode ? (
            new URLSearchParams(window.location.search).get("recover-password") === "1" ? (
              <form className="login-form" onSubmit={handlePasswordRecoveryCompletion}>
                <p className="login-copy">Choisissez un nouveau mot de passe pour votre compte.</p>
                <label>
                  Nouveau mot de passe
                  <input type="password" minLength={6} autoComplete="new-password" value={passwordRecoveryDraft.password} onChange={(event) => setPasswordRecoveryDraft((current) => ({ ...current, password: event.target.value }))} required />
                </label>
                <label>
                  Confirmer le nouveau mot de passe
                  <input type="password" minLength={6} autoComplete="new-password" value={passwordRecoveryDraft.confirmation} onChange={(event) => setPasswordRecoveryDraft((current) => ({ ...current, confirmation: event.target.value }))} required />
                </label>
                {passwordRecoveryError ? <p className="error-text">{passwordRecoveryError}</p> : null}
                <div className="login-recovery-actions">
                  <button className="ghost-btn muted" type="button" onClick={closePasswordRecovery} disabled={passwordRecoveryBusy}>Retour</button>
                  <button className="primary-btn login-submit-btn" type="submit" disabled={passwordRecoveryBusy}>{passwordRecoveryBusy ? "Mise a jour..." : "Enregistrer le nouveau mot de passe"}</button>
                </div>
              </form>
            ) : (
              <form className="login-form" onSubmit={handlePasswordRecoveryRequest}>
                <p className="login-copy">Entrez l'adresse e-mail reelle associee au compte. Nous vous enverrons un lien valable une seule fois.</p>
                <label>
                  Adresse e-mail du compte
                  <input type="email" value={passwordRecoveryEmail} onChange={(event) => setPasswordRecoveryEmail(event.target.value)} placeholder="votre@email.com" autoComplete="email" required />
                </label>
                {passwordRecoveryMessage ? <p className="success-text">{passwordRecoveryMessage}</p> : null}
                {passwordRecoveryError ? <p className="error-text">{passwordRecoveryError}</p> : null}
                <p className="login-recovery-note">Pour une adresse e-mail interne ou inexistante, demandez au super-admin de reinitialiser le mot de passe dans « Utilisateurs ».</p>
                <div className="login-recovery-actions">
                  <button className="ghost-btn muted" type="button" onClick={closePasswordRecovery} disabled={passwordRecoveryBusy}>Retour a la connexion</button>
                  <button className="primary-btn login-submit-btn" type="submit" disabled={passwordRecoveryBusy}>{passwordRecoveryBusy ? "Envoi..." : "Envoyer le lien"}</button>
                </div>
              </form>
            )
          ) : (
          <form className="login-form" onSubmit={handleLogin}>
            <label>
              Adresse e-mail ou identifiant
              <input
                value={loginIdentifier}
                onChange={(event) => setLoginIdentifier(event.target.value)}
                placeholder="votre@email.com"
                autoComplete="username"
              />
            </label>
            <label>
              Mot de passe
              <div className="password-input-wrap">
                <input
                  type={showLoginPassword ? "text" : "password"}
                  value={loginPassword}
                  onChange={(event) => setLoginPassword(event.target.value)}
                  placeholder="Votre mot de passe"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  onClick={() => setShowLoginPassword((current) => !current)}
                  aria-label={showLoginPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {showLoginPassword ? <path d="M3 3l18 18" /> : null}
                  </svg>
                </button>
              </div>
            </label>

            {loginError ? <p className="error-text">{loginError}</p> : null}
            {startupIssue ? <p className="error-text startup-error">{startupIssue}</p> : null}

            <button
              className="primary-btn login-submit-btn"
              type="submit"
              disabled={loginBusy || (!repository.hasSupabaseConfig && activeAccounts.length === 0)}
            >
              {loginBusy ? "Connexion..." : "Se connecter"}
            </button>
            <button className="login-forgot-password" type="button" onClick={openPasswordRecovery}>
              Mot de passe oublie ?
            </button>
          </form>
          )}

          {!repository.hasSupabaseConfig && activeAccounts.length === 0 ? (
            <EmptyState
              title="Aucun compte actif"
              description="Ajoutez d'abord un utilisateur pour pouvoir ouvrir un espace de travail."
            />
          ) : null}
        </article>

        <div className="login-footer">
          <span>Developpeur : Ir Roberto</span>
          <span>Contact : +243 812681339</span>
          <span>walikaletoworld.rt@gmail.com</span>
        </div>

        {toast ? (
          <div className={`toast ${toast.tone}`} role="status" aria-live="polite">
            {toast.message}
          </div>
        ) : null}
      </div>
    );
  }

  async function handleSelectSale(saleId: number) {
    const detail = await repository.getSaleDetail(saleId);
    setSelectedSaleDetail(detail);
    setInvoiceMoneyDraft({
      currency: detail?.invoiceCurrency === "USD" ? "USD" : "CDF",
      rate: String(detail?.invoiceRate ?? readSavedRate() ?? ""),
    });
    setInvoiceMessage("");
    setActiveModal("saleDetail");
  }

  /** Saves the currency chosen for this sale's A4 invoice, so a reprint gives the same invoice. */
  async function applyInvoiceMoney() {
    if (!selectedSaleDetail) return;
    const currency = invoiceMoneyDraft.currency;
    const rate = currency === "USD" ? normalizeRate(invoiceMoneyDraft.rate) : null;
    const savedCurrency = selectedSaleDetail.invoiceCurrency === "USD" ? "USD" : "CDF";
    if (currency === savedCurrency && rate === (selectedSaleDetail.invoiceRate ?? null)) return;
    const updated = await repository.setSaleInvoiceCurrency(selectedSaleDetail.id, currency, rate);
    if (rate) saveRate(rate);
    if (updated) setSelectedSaleDetail(updated);
  }

  async function handlePrintInvoice() {
    if (!selectedSaleDetail) {
      return;
    }

    try {
      await applyInvoiceMoney();
      const success = await repository.printSaleInvoice(selectedSaleDetail.id, signDocuments);
      setInvoiceMessage(success ? "La fenetre de facture a ete ouverte avec les actions d'impression." : "Impossible d'imprimer cette facture.");
      showToast(
        success ? "success" : "error",
        success ? "La fenetre de facture a ete ouverte avec les actions d'impression." : "Impossible d'imprimer cette facture."
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible d'imprimer cette facture.";
      setInvoiceMessage(message);
      showToast("error", message);
    }
  }

  async function handleExportInvoicePdf() {
    if (!selectedSaleDetail) {
      return;
    }

    try {
      await applyInvoiceMoney();
      const result = await repository.exportSalePdf(selectedSaleDetail.id, signDocuments);
      setInvoiceMessage(result ? `PDF exporte: ${result}` : "Export PDF annule ou impossible.");
      showToast(result ? "success" : "info", result ? `PDF exporte: ${result}` : "Export PDF annule ou impossible.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible d'exporter cette facture en PDF.";
      setInvoiceMessage(message);
      showToast("error", message);
    }
  }

  async function handlePrintReceipt() {
    if (!selectedSaleDetail) {
      return;
    }

    try {
      const success = await repository.printSaleReceipt(selectedSaleDetail.id);
      const message = success
        ? "La fenetre du ticket 80 mm a ete ouverte pour impression XPrinter."
        : "Impossible d'imprimer ce ticket 80 mm.";
      setInvoiceMessage(message);
      showToast(success ? "success" : "error", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible d'imprimer ce ticket 80 mm.";
      setInvoiceMessage(message);
      showToast("error", message);
    }
  }

  async function handleExportReceiptPdf() {
    if (!selectedSaleDetail) {
      return;
    }

    try {
      const result = await repository.exportSaleReceiptPdf(selectedSaleDetail.id);
      const message = result ? `Ticket PDF exporte: ${result}` : "Export du ticket PDF annule ou impossible.";
      setInvoiceMessage(message);
      showToast(result ? "success" : "info", message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Impossible d'exporter ce ticket 80 mm en PDF.";
      setInvoiceMessage(message);
      showToast("error", message);
    }
  }

  return (
    <div className={`app-shell ${activeModal === "expenseReport" ? "printing-expense-report" : ""}`.trim()}>
      <header className="topbar">
        <div className="topbar-main">
          <div className="brand">
            <div className="brand-logo-shell brand-logo-banner">
              <img className="brand-logo" src={brandLogoCropped} alt={COMPANY_NAME} />
            </div>
            <div className="brand-copy">
              <p className="brand-title">{COMPANY_NAME}</p>
              <p className="brand-subtitle">Gestion des stocks</p>
              <p className="brand-legal">
                RCCM : {COMPANY_RCCM} | Id. Nat : {COMPANY_ID_NAT}
              </p>
            </div>
          </div>

          <label className="global-search-shell" aria-label="Recherche globale">
            <span className="global-search-icon" aria-hidden="true">
              Rechercher
            </span>
            <input
              className="global-search-input"
              value={globalSearch}
              onChange={(event) => handleGlobalSearchChange(event.target.value)}
              placeholder="Recherche globale..."
            />
          </label>

          <div className="topbar-actions">
            <span className={`status-chip ${syncStatus.online && repository.hasSupabaseConfig ? "online" : ""}`}>
              {!repository.hasSupabaseConfig ? "Sync non configuree" : syncStatus.online ? "En ligne" : "Hors ligne"}
            </span>
            {repository.isDesktop ? (
              <>
            {syncStatus.pendingChanges > 0 ? (
              <button
                className={`status-chip sync-chip status-chip-button ${syncStatus.cloudHasChanges ? "warning" : ""}`}
                type="button"
                onClick={() => void handleOpenPendingSyncSelector()}
                disabled={syncBusy}
              >
                {`En attente (${syncStatus.pendingChanges})`}
              </button>
            ) : (
              <span className={`status-chip sync-chip ${syncStatus.cloudHasChanges ? "warning" : ""}`}>
                {syncStatus.cloudHasChanges ? "Cloud modifie" : syncStatus.lastSyncedAt ? "Derniere sync OK" : "Sync non lancee"}
              </span>
            )}
            <button
              className="topbar-action-btn"
              type="button"
              onClick={handleSyncButtonClick}
              disabled={syncBusy}
            >
              {syncBusy ? "Synchronisation..." : "Synchroniser"}
            </button>
                {isSuperAdmin || isAdministrator ? (
                  <button
                    className="topbar-action-btn"
                    type="button"
                    title="Copie de toutes les donnees de ce PC dans un fichier"
                    onClick={() => void handleCreateBackup()}
                  >
                    Sauvegarder
                  </button>
                ) : null}
              </>
            ) : null}
            <div className="user-inline-card">
              <span className="user-inline-name">{currentUser.email}</span>
              <span className="role-pill">{currentUser.role}</span>
            </div>
            <button className="logout-square-btn" type="button" onClick={() => void handleLogout()} aria-label="Deconnexion">
              Sortir
            </button>
          </div>
        </div>

        <div className="topbar-tabs">
          <nav className="nav-tabs" aria-label="Navigation principale">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                className={`nav-tab ${activeTab === tab.id ? "active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
                {tab.id === "debts" && openDebts.length > 0 ? (
                  <span className={`nav-tab-badge ${overdueDebts.length > 0 ? "danger" : ""}`}>{openDebts.length}</span>
                ) : null}
                {tab.id === "orders" && productsToOrderCount > 0 ? <span className="nav-tab-badge">{productsToOrderCount}</span> : null}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="content">
        {activeTab === "dashboard" && (
          <>
            <section className="hero-card">
              <div className="hero-overview">
                <p className="eyebrow">Vue d'ensemble</p>
                <h1>Pilotage central de votre papeterie</h1>
                <p className="hero-copy">
                  Retrouvez dans un seul espace le suivi des produits, des clients, du stock,
                  des ventes, des utilisateurs et des activites recentes.
                </p>

                <div className="hero-story-grid">
                  <article className="hero-story-card">
                    <span className="hero-story-label">A propos de l'entreprise</span>
                    <h3>{COMPANY_NAME} est un etablissement de reference qui rapproche la technologie des besoins quotidiens.</h3>
                    <p>
                      Depuis plus de 4 ans, l'entreprise facilite l'acces a Internet, accompagne la
                      population par des formations en informatique et propose des services pratiques
                      tels que le secretariat, la papeterie, les impressions et d'autres prestations
                      de proximite.
                    </p>
                    <p className="hero-story-note">
                      Sa mission est d'offrir un service moderne, utile et accessible, avec une
                      organisation claire pour mieux servir les clients au quotidien.
                    </p>
                    <div className="hero-activity-row">
                      <span className="hero-activity-chip">Internet</span>
                      <span className="hero-activity-chip">Formation</span>
                      <span className="hero-activity-chip">Secretariat</span>
                      <span className="hero-activity-chip">Papeterie</span>
                      <span className="hero-activity-chip">Impression</span>
                    </div>
                  </article>

                  <article className="hero-story-card accent">
                    <span className="hero-story-label">Ce que fait l'application</span>
                    <ul className="hero-feature-list">
                      <li>Suivre les produits, les quantites, les seuils d'alerte et les mouvements de stock.</li>
                      <li>Enregistrer les ventes, les services, les clients et les approvisionnements.</li>
                      <li>Controler les depenses, les utilisateurs et l'historique des activites.</li>
                      <li>Travailler en local sur desktop puis synchroniser avec Supabase quand Internet revient.</li>
                    </ul>
                  </article>
                </div>

                <div className="hero-pill-row">
                  <span className="hero-pill">Papeterie</span>
                  <span className="hero-pill">Stock & ventes</span>
                  <span className="hero-pill">Mode hors ligne</span>
                  <span className="hero-pill">Synchronisation cloud</span>
                </div>
              </div>

              <div className="dashboard-summary">
                <article className="metric-card">
                  <span>Unites en stock</span>
                  <strong>{metrics.totalStock.toLocaleString("fr-FR")}</strong>
                </article>
                <article className="metric-card">
                  <span>Produits suivis</span>
                  <strong>{metrics.totalProducts}</strong>
                </article>
                <article className="metric-card">
                  <span>Ventes du jour</span>
                  <strong>{metrics.dailySales}</strong>
                </article>
                <article className="metric-card">
                  <span>Montant vendu</span>
                  <strong>{formatCurrency(dashboardFilteredSalesAmount)}</strong>
                  <div className="metric-card-inline-filter">
                    <select
                      value={dashboardSalesPreset}
                      onChange={(event) => setDashboardSalesPreset(event.target.value as SalesPeriodPreset)}
                    >
                      <option value="today">Aujourd'hui</option>
                      <option value="7d">7 derniers jours</option>
                      <option value="30d">30 derniers jours</option>
                      <option value="90d">90 derniers jours</option>
                      <option value="month">Mois en cours</option>
                      <option value="year">Annee en cours</option>
                      <option value="all">Toutes les periodes</option>
                      <option value="custom">Periode personnalisee</option>
                    </select>
                  </div>
                  {dashboardSalesPreset === "custom" ? (
                    <div className="metric-card-date-range">
                      <input
                        type="date"
                        value={dashboardSalesStart}
                        onChange={(event) => setDashboardSalesStart(event.target.value)}
                      />
                      <input
                        type="date"
                        value={dashboardSalesEnd}
                        onChange={(event) => setDashboardSalesEnd(event.target.value)}
                      />
                    </div>
                  ) : null}
                </article>
                <article className="metric-card warning">
                  <span>Depenses engagees</span>
                  <strong>{formatCurrency(metrics.totalExpenses ?? 0)}</strong>
                </article>
                <article className="metric-card success">
                  <span>Solde net</span>
                  <strong>{formatCurrency(metrics.netSalesAmount ?? 0)}</strong>
                </article>
                <article className="metric-card">
                  <span>Fournisseurs</span>
                  <strong>{metrics.suppliers}</strong>
                </article>
                <article className="metric-card warning">
                  <span>Alertes stock</span>
                  <strong>{dashboardLowStockCount}</strong>
                </article>
                <article className="metric-card neutral">
                  <span>Clients comptoir</span>
                  <strong>{dashboardCounterSalesCount}</strong>
                </article>
              </div>
            </section>

            <section className="dashboard-grid">
              <article className="panel-card">
                <div className="panel-header">
                  <h2>Fonctionnement</h2>
                </div>
                <div className="status-stack">
                  <span className="pill success">{repository.isDesktop ? "Pret a servir" : "Disponible partout"}</span>
                  <span className="pill info">{repository.hasSupabaseConfig ? "Donnees securisees" : "Controle recommande"}</span>
                  <span className="pill neutral">{loading ? "Mise a jour en cours..." : "Tout est en ordre"}</span>
                </div>
              </article>
              <article className="panel-card">
                <div className="panel-header">
                  <h2>Synthese d'activite</h2>
                </div>
                <ul className="detail-list">
                  <li>{products.length} produits suivis.</li>
                  <li>{clients.length} clients enregistres.</li>
                  <li>{users.length} utilisateurs disponibles.</li>
                  <li>{currentStock.filter((item) => item.currentStock <= item.alertThreshold).length} alertes de stock.</li>
                </ul>
              </article>
              <article className="panel-card">
                <div className="panel-header">
                  <h2>Points d'attention</h2>
                </div>
                <div className="dashboard-alerts">
                  {canCreateInventory && productsToOrderCount > 0 ? (
                    <button className="dashboard-alert-chip warning" type="button" onClick={() => setActiveTab("orders")}>
                      {dashboardLowStockCount} stock(s) a surveiller : {productsToOrderCount} produit(s) a commander
                    </button>
                  ) : (
                    <span className="dashboard-alert-chip warning">{dashboardLowStockCount} stock(s) a surveiller</span>
                  )}
                  {openDebts.length > 0 ? (
                    <button
                      className={`dashboard-alert-chip ${overdueDebts.length > 0 ? "danger" : "warning"}`}
                      type="button"
                      onClick={() => setActiveTab("debts")}
                    >
                      {openDebts.length} dette(s) client : {formatCurrency(totalOpenDebt)}
                      {overdueDebts.length > 0 ? ` (${overdueDebts.length} en retard)` : ""}
                    </button>
                  ) : null}
                  <span className="dashboard-alert-chip success">{metrics.dailySales} vente(s) aujourd'hui</span>
                  <span className="dashboard-alert-chip neutral">{users.length} utilisateur(s) disponibles</span>
                </div>
              </article>
              <article className="panel-card">
                <div className="panel-header">
                  <h2>Acces rapides</h2>
                </div>
                <div className="dashboard-actions">
                  <button className="ghost-btn" type="button" onClick={() => setActiveTab("products")}>
                    Ouvrir produits
                  </button>
                  <button className="ghost-btn" type="button" onClick={() => setActiveTab("sales")}>
                    Ouvrir ventes
                  </button>
                  <button className="ghost-btn" type="button" onClick={() => setActiveTab("current-stock")}>
                    Ouvrir stock
                  </button>
                </div>
              </article>
              <article className="panel-card sales-trends-card">
                <div className="panel-header">
                  <h2>Tendance des ventes</h2>
                </div>
                <div className="sales-trends-toolbar">
                  <label>
                    <span>Periode</span>
                    <select value={salesTrendPreset} onChange={(event) => setSalesTrendPreset(event.target.value as SalesTrendPreset)}>
                      <option value="7d">7 derniers jours</option>
                      <option value="30d">30 derniers jours</option>
                      <option value="90d">90 derniers jours</option>
                      <option value="month">Mois en cours</option>
                      <option value="year">Annee en cours</option>
                      <option value="custom">Personnalisee</option>
                    </select>
                  </label>
                  <label>
                    <span>Regroupement</span>
                    <select
                      value={salesTrendGrouping}
                      onChange={(event) => setSalesTrendGrouping(event.target.value as SalesTrendGrouping)}
                    >
                      <option value="day">Jour</option>
                      <option value="week">Semaine</option>
                      <option value="month">Mois</option>
                      <option value="year">Annee</option>
                    </select>
                  </label>
                  {salesTrendPreset === "custom" ? (
                    <>
                      <label>
                        <span>Du</span>
                        <input type="date" value={salesTrendStart} onChange={(event) => setSalesTrendStart(event.target.value)} />
                      </label>
                      <label>
                        <span>Au</span>
                        <input type="date" value={salesTrendEnd} onChange={(event) => setSalesTrendEnd(event.target.value)} />
                      </label>
                    </>
                  ) : null}
                </div>

                <div className="sales-summary compact-summary sales-trends-summary">
                  <div className="sales-indicator neutral">
                    <span>Montant sur la periode</span>
                    <strong>{formatCurrency(salesTrendTotalAmount)}</strong>
                  </div>
                  <div className="sales-indicator success">
                    <span>Nombre de ventes</span>
                    <strong>{salesTrendSalesCount}</strong>
                  </div>
                  <div className="sales-indicator neutral">
                    <span>Panier moyen</span>
                    <strong>{formatCurrency(salesTrendAverageTicket)}</strong>
                  </div>
                  <div className="sales-indicator warning">
                    <span>Meilleure periode</span>
                    <strong>{salesTrendPeak ? `${salesTrendPeak.label} - ${formatCurrency(salesTrendPeak.amount)}` : "Aucune vente"}</strong>
                  </div>
                </div>

                {salesTrendData.length === 0 ? (
                  <EmptyState
                    title="Aucune vente sur cette periode"
                    description="Change la periode ou enregistre de nouvelles ventes pour afficher le graphique."
                  />
                ) : (
                  <div className="bar-chart" aria-label="Graphique des ventes par periode">
                    {salesTrendData.map((item) => {
                      const height = salesTrendMaxAmount > 0 ? Math.max((item.amount / salesTrendMaxAmount) * 100, 12) : 12;
                      return (
                        <div className="bar-wrap" key={item.key}>
                          <strong>{formatCurrency(item.amount)}</strong>
                          <div
                            className="bar"
                            style={{ height: `${height}%` }}
                            title={`${item.label}: ${formatCurrency(item.amount)} pour ${item.count} vente(s)`}
                          />
                          <span>{item.label}</span>
                          <small>{item.count} vente(s)</small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="panel-card">
                <div className="panel-header">
                  <h2>Ventes vs depenses</h2>
                </div>
                <p className="history-maintenance-note">Comparaison mensuelle sur les 6 derniers mois pour suivre l'equilibre de l'activite.</p>
                {monthlyComparisonMax === 0 ? (
                  <EmptyState
                    title="Aucune donnee exploitable"
                    description="Ajoutez des ventes ou des depenses pour alimenter ce graphique comparatif."
                  />
                ) : (
                  <div className="comparison-chart" aria-label="Comparaison mensuelle des ventes et des depenses">
                    {monthlyComparisonData.map((item) => {
                      const salesHeight =
                        monthlyComparisonMax > 0 ? Math.max((item.salesAmount / monthlyComparisonMax) * 100, item.salesAmount > 0 ? 10 : 0) : 0;
                      const expensesHeight =
                        monthlyComparisonMax > 0
                          ? Math.max((item.expensesAmount / monthlyComparisonMax) * 100, item.expensesAmount > 0 ? 10 : 0)
                          : 0;

                      return (
                        <div className="comparison-chart-item" key={item.key}>
                          <strong>{item.label}</strong>
                          <div className="comparison-chart-bars">
                            <div
                              className="comparison-bar sales"
                              style={{ height: `${salesHeight}%` }}
                              title={`Ventes ${item.label}: ${formatCurrency(item.salesAmount)}`}
                            />
                            <div
                              className="comparison-bar expenses"
                              style={{ height: `${expensesHeight}%` }}
                              title={`Depenses ${item.label}: ${formatCurrency(item.expensesAmount)}`}
                            />
                          </div>
                          <small>V {formatCurrency(item.salesAmount)}</small>
                          <small>D {formatCurrency(item.expensesAmount)}</small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="panel-card">
                <div className="panel-header">
                  <h2>Top clients</h2>
                </div>
                <p className="history-maintenance-note">Les 5 clients qui ont genere le plus de chiffre d'affaires sur les ventes enregistrees.</p>
                {topClients.length === 0 ? (
                  <EmptyState
                    title="Aucun classement disponible"
                    description="Les meilleurs clients apparaitront ici des que les ventes seront enregistrees."
                  />
                ) : (
                  <div className="ranking-list" aria-label="Classement des meilleurs clients">
                    {topClients.map((item, index) => {
                      const width = topClientsMaxAmount > 0 ? Math.max((item.amount / topClientsMaxAmount) * 100, 16) : 16;
                      return (
                        <div className="ranking-item" key={`${item.clientName}-${index}`}>
                          <div className="ranking-head">
                            <span className="ranking-index">{index + 1}</span>
                            <div className="ranking-copy">
                              <strong>{item.clientName}</strong>
                              <small>{item.count} vente(s)</small>
                            </div>
                            <span className="ranking-value">{formatCurrency(item.amount)}</span>
                          </div>
                          <div className="ranking-track">
                            <div className="ranking-fill" style={{ width: `${width}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            </section>
          </>
        )}

        {activeTab === "products" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Produits</h2>
              <div className="panel-header-actions">
                {canCreateInventory ? (
                  <button className="primary-btn" type="button" onClick={openProductCreateModal}>
                    Nouveau produit
                  </button>
                ) : null}
              </div>
            </div>
            <div className="products-summary">
              <div className="products-indicator neutral">
                <span>Produits affiches</span>
                <strong>{filteredProducts.length}</strong>
              </div>
              <div className="products-indicator success">
                <span>Valeur achat</span>
                <strong>{formatCurrency(totalProductStockValue)}</strong>
              </div>
              <div className="products-indicator neutral">
                <span>Categories</span>
                <strong>{productCategoriesCount}</strong>
              </div>
              <div className="products-indicator warning">
                <span>Seuil atteint</span>
                <strong>{lowStockProductsCount}</strong>
              </div>
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par code, nom, categorie ou fournisseur"
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
              />
              <span className="section-count">{filteredProducts.length} resultat(s)</span>
            </div>
            {products.length === 0 ? (
              <EmptyState
                title="Aucun produit enregistre"
                description="Ajoutez votre premier produit pour commencer a gerer le stock et les ventes."
              />
            ) : filteredProducts.length === 0 ? (
              <EmptyState title="Aucun produit trouve" description="Essayez un autre mot-cle pour affiner votre recherche." />
            ) : (
              <div className="table-wrap products-table-wrap">
                <table className="products-table">
                  <thead>
                    <tr>
                      <th>
                        <button className="sort-header-btn" type="button" onClick={() => handleProductSort("code")}>
                          Code{getProductSortIndicator("code")}
                        </button>
                      </th>
                      <th>
                        <button className="sort-header-btn" type="button" onClick={() => handleProductSort("name")}>
                          Nom{getProductSortIndicator("name")}
                        </button>
                      </th>
                      <th>
                        <button className="sort-header-btn" type="button" onClick={() => handleProductSort("category")}>
                          Categorie{getProductSortIndicator("category")}
                        </button>
                      </th>
                      {isSuperAdmin ? (
                        <th>
                          <button className="sort-header-btn" type="button" onClick={() => handleProductSort("purchasePrice")}>
                            Prix achat{getProductSortIndicator("purchasePrice")}
                          </button>
                        </th>
                      ) : null}
                      <th>
                        <button className="sort-header-btn" type="button" onClick={() => handleProductSort("sellingPrice")}>
                          Prix de vente{getProductSortIndicator("sellingPrice")}
                        </button>
                      </th>
                      <th>
                        <button className="sort-header-btn" type="button" onClick={() => handleProductSort("alertThreshold")}>
                          Seuil{getProductSortIndicator("alertThreshold")}
                        </button>
                      </th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedFilteredProducts.map((item) => (
                      <tr key={item.id}>
                        <td className="products-code-cell">{item.code}</td>
                        <td>{item.name}</td>
                        <td>
                          <span className="products-category-badge">{item.category}</span>
                        </td>
                        {isSuperAdmin ? <td>{formatCurrency(item.purchasePrice)}</td> : null}
                        <td className="products-price-cell">
                          {formatCurrency(item.sellingPrice)}
                          {hasPack(item) ? (
                            <small className="pack-price-note">
                              {describePack(item.packLabel, item.packSize)} : {formatCurrency(Number(item.packPrice))}
                            </small>
                          ) : null}
                        </td>
                        <td>
                          <span className={`products-threshold-badge ${item.quantity <= item.alertThreshold ? "warning" : "success"}`}>
                            {item.alertThreshold}
                          </span>
                        </td>
                        <td className="actions-cell">
                          {canEditInventory || canDeleteInventory ? (
                            <>
                              {canEditInventory ? (
                              <button className="warn-btn" onClick={() => handleEdit(item)} type="button">
                                Modifier
                              </button>
                              ) : null}
                              {canDeleteInventory ? (
                              <button
                                className="danger-btn"
                                onClick={() =>
                                  askConfirmation({
                                    title: "Supprimer ce produit",
                                    message: `Le produit ${item.name} sera retire de la liste. Cette action est irreversible.`,
                                    actionLabel: "Supprimer le produit",
                                    tone: "danger",
                                    onConfirm: () => handleDelete(item.id),
                                  })
                                }
                                type="button"
                              >
                                Supprimer
                              </button>
                              ) : null}
                            </>
                          ) : (
                            <span className="section-count">Lecture seule</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "services" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Services</h2>
              <div className="panel-header-actions">
                {canCreateInventory ? (
                  <button className="primary-btn" type="button" onClick={openServiceModal}>
                    Nouveau service
                  </button>
                ) : null}
              </div>
            </div>
            <div className="products-summary">
              <div className="products-indicator neutral">
                <span>Services affiches</span>
                <strong>{filteredServices.length}</strong>
              </div>
              <div className="products-indicator success">
                <span>Services actifs</span>
                <strong>{activeServicesCount}</strong>
              </div>
              <div className="products-indicator neutral">
                <span>Categories</span>
                <strong>{serviceCategoriesCount}</strong>
              </div>
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par nom, categorie, description ou etat"
                value={serviceSearch}
                onChange={(event) => setServiceSearch(event.target.value)}
              />
              <span className="section-count">{filteredServices.length} resultat(s)</span>
            </div>
            {services.length === 0 ? (
              <EmptyState
                title="Aucun service enregistre"
                description="Ajoutez ici les prestations comme saisie, impression, scan ou maintenance."
              />
            ) : filteredServices.length === 0 ? (
              <EmptyState title="Aucun service trouve" description="Aucun service ne correspond a votre recherche." />
            ) : (
              <div className="table-wrap products-table-wrap">
                <table className="products-table">
                  <thead>
                    <tr>
                      <th>Service</th>
                      <th>Categorie</th>
                      <th>Prix unitaire</th>
                      <th>Description</th>
                      <th>Etat</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServices.map((item) => (
                      <tr key={item.id}>
                        <td className="products-code-cell">{item.name}</td>
                        <td>{item.category}</td>
                        <td className="products-price-cell">{formatCurrency(item.unitPrice)}</td>
                        <td>{item.description || "-"}</td>
                        <td>
                          <span className={`products-threshold-badge ${item.active ? "success" : "warning"}`}>
                            {item.active ? "Actif" : "Inactif"}
                          </span>
                        </td>
                        <td className="actions-cell">
                          {canCreateInventory ? (
                            <button className="warn-btn" type="button" onClick={() => openServiceEditModal(item)}>
                              Modifier
                            </button>
                          ) : (
                            <span className="section-count">Lecture seule</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "expenses" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Depenses engagees</h2>
              <div className="panel-header-actions">
                {canManageExpenses ? (
                  <button className="primary-btn" type="button" onClick={openExpenseModal}>
                    Nouvelle depense
                  </button>
                ) : null}
                <button className="ghost-btn" type="button" onClick={() => void openExpenseReportModal()} disabled={expenseReportBusy}>
                  {expenseReportBusy ? "Generation..." : "Generer le rapport complet"}
                </button>
              </div>
            </div>
            <div className="sales-trends-toolbar">
              <label>
                <span>Periode du rapport</span>
                <select
                  value={expenseReportPeriodPreset}
                  onChange={(event) => setExpenseReportPeriodPreset(event.target.value as ExpenseReportPeriodPreset)}
                >
                  <option value="today">Aujourd'hui</option>
                  <option value="30d">30 derniers jours</option>
                  <option value="month">Mois en cours</option>
                  <option value="year">Annee en cours</option>
                  <option value="all">Toutes les periodes</option>
                  <option value="custom">Personnalisee</option>
                </select>
              </label>
              {expenseReportPeriodPreset === "custom" ? (
                <>
                  <label>
                    <span>Date debut</span>
                    <input
                      type="date"
                      value={expenseReportPeriodStart}
                      onChange={(event) => setExpenseReportPeriodStart(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Date fin</span>
                    <input
                      type="date"
                      value={expenseReportPeriodEnd}
                      onChange={(event) => setExpenseReportPeriodEnd(event.target.value)}
                    />
                  </label>
                </>
              ) : null}
            </div>
            <div className="sales-summary compact-summary">
              <div className="sales-indicator warning">
                <span>Total des depenses</span>
                <strong>{formatCurrency(expensesTotal)}</strong>
              </div>
              <div className="sales-indicator neutral">
                <span>Nombre d'ecritures</span>
                <strong>{filteredExpenses.length}</strong>
              </div>
              <div className="sales-indicator success">
                <span>Impact sur le vendu</span>
                <strong>{formatCurrency((metrics.netSalesAmount ?? 0))}</strong>
              </div>
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par nature, detail, usage, approbateur ou utilisateur"
                value={expenseSearch}
                onChange={(event) => setExpenseSearch(event.target.value)}
              />
              <span className="section-count">{filteredExpenses.length} resultat(s)</span>
            </div>
            {expenses.length === 0 ? (
              <EmptyState
                title="Aucune depense enregistree"
                description="Enregistrez ici les depenses engagees pour suivre leur impact sur le resultat des ventes."
              />
            ) : filteredExpenses.length === 0 ? (
              <EmptyState title="Aucune depense trouvee" description="Aucune depense ne correspond a votre recherche." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Nature</th>
                      <th>Detail</th>
                      <th>Montant</th>
                      <th>Utilisateur</th>
                      <th>Approuve par</th>
                      <th>Usage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredExpenses.map((item) => (
                      <tr key={item.id}>
                        <td>{item.date}</td>
                        <td>{item.nature}</td>
                        <td>{item.detail}</td>
                        <td>{formatCurrency(item.amount)}</td>
                        <td>{item.requestedBy}</td>
                        <td>{item.approvedBy}</td>
                        <td>{item.purpose}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "initial-stock" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Stock initial</h2>
              <div className="panel-header-actions">
                {canManageInventoryCycles ? (
                  <button
                    className="ghost-btn"
                    type="button"
                    onClick={() =>
                      askConfirmation({
                        title: "Passer a une nouvelle serie",
                        message: `La numerotation actuelle sera cloturee et une nouvelle serie de factures demarrera a 0001. Utilisez cette action apres votre inventaire.`,
                        actionLabel: "Demarrer la nouvelle serie",
                        onConfirm: () => handleAdvanceInvoiceSeries(),
                      })
                    }
                  >
                    Nouvelle serie apres inventaire
                  </button>
                ) : null}
              </div>
            </div>
            <p className="hero-copy">
              Le stock initial est enregistre a la creation d'un produit. Le super administrateur peut le corriger : le stock
              actuel est recalcule et la correction (ancienne valeur, nouvelle valeur, motif) reste dans l'historique d'activite.
            </p>
            {invoiceSeriesInfo ? (
              <div className="sales-summary compact-summary">
                <div className="sales-indicator neutral">
                  <span>Serie active</span>
                  <strong>S{invoiceSeriesInfo.seriesLabel}{invoiceSeriesInfo.yearCode}</strong>
                </div>
                <div className="sales-indicator success">
                  <span>Prochaine facture</span>
                  <strong>{invoiceSeriesInfo.nextReference}</strong>
                </div>
                <div className={`sales-indicator ${invoiceSeriesInfo.deviceCode ? "neutral" : "warning"}`}>
                  <span>Code poste</span>
                  <strong>{invoiceSeriesInfo.deviceCode ?? "Non defini"}</strong>
                </div>
              </div>
            ) : null}
            {repository.isDesktop && invoiceSeriesInfo && !invoiceSeriesInfo.deviceCode ? (
              <p className="error-text">
                Ce poste n'a pas encore de code : les ventes sont bloquees. Chaque PC doit avoir un code different (P1, P2...)
                pour que deux postes ne produisent jamais le meme numero de facture.
                {isSuperAdmin ? "" : " Demandez au super administrateur de le definir."}
              </p>
            ) : null}
            {repository.isDesktop && isSuperAdmin ? (
              <form className="section-tools" onSubmit={handleSaveDeviceCode}>
                <input
                  className="table-search-input"
                  placeholder={invoiceSeriesInfo?.deviceCode ? `Nouveau code poste (actuel : ${invoiceSeriesInfo.deviceCode})` : "Code de ce poste, ex. P1"}
                  value={deviceCodeDraft}
                  onChange={(event) => setDeviceCodeDraft(event.target.value)}
                  maxLength={3}
                  required
                />
                <button className="ghost-btn" type="submit">
                  {invoiceSeriesInfo?.deviceCode ? "Changer le code poste" : "Definir le code poste"}
                </button>
              </form>
            ) : null}
            {products.length === 0 ? (
              <EmptyState
                title="Aucun stock initial disponible"
                description="Le stock initial apparaitra ici apres l'enregistrement de vos premiers produits."
              />
            ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th>Quantite initiale</th>
                    <th>Stock actuel</th>
                    {isSuperAdmin ? <th>Prix d'achat</th> : null}
                    <th>Unite</th>
                    {isSuperAdmin ? <th>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {products.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td>{initialStockByProduct.get(item.id) ?? 0}</td>
                      <td>{item.quantity}</td>
                      {isSuperAdmin ? <td>{formatCurrency(item.purchasePrice)}</td> : null}
                      <td>{item.unit}</td>
                      {isSuperAdmin ? (
                        <td className="actions-cell">
                          <button className="warn-btn" type="button" onClick={() => openInitialStockCorrection(item.id)}>
                            Corriger
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}

        {activeTab === "replenishments" && (
          <section className="panel-card supply-card">
            <div className="panel-header supply-header">
              <h2>Reapprovisionnements</h2>
              <div className="action-strip">
                {canCreateInventory ? (
                  <button className="primary-btn" type="button" onClick={() => openReplenishmentModal()}>
                    Nouvel approvisionnement
                  </button>
                ) : null}
                <button className="ghost-btn" type="button" onClick={openSupplyHistoryModal}>
                  Historique d'approvisionnement
                </button>
                <button className="ghost-btn" type="button" onClick={() => void handleImportReplenishmentCsv()}>
                  Importer Excel
                </button>
                <button className="ghost-btn success" type="button" onClick={() => void handleExportReplenishmentHistory()}>
                  Exporter Excel
                </button>
                <button className="ghost-btn muted" type="button" onClick={() => void handleExportReplenishmentTemplate()}>
                  Modele Excel
                </button>
              </div>
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher un produit ou un fournisseur"
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
              />
              <span className="section-count">{replenishmentProducts.length} resultat(s)</span>
            </div>
            {allReplenishmentProducts.length === 0 ? (
              <EmptyState
                title="Aucun reapprovisionnement a afficher"
                description="Aucun produit n'a encore ete reapprovisionne dans le cycle d'inventaire en cours."
              />
            ) : replenishmentProducts.length === 0 ? (
              <EmptyState title="Aucun element trouve" description="Essayez une autre recherche pour retrouver un produit." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Nom</th>
                      {isSuperAdmin ? <th>Prix d'achat</th> : null}
                      <th>Prix de vente</th>
                      <th>Stock</th>
                      <th>Fournisseur</th>
                    </tr>
                  </thead>
                  <tbody>
                    {replenishmentProducts.map((item) => (
                      <tr key={item.id}>
                        <td>{item.name}</td>
                        {isSuperAdmin ? <td>{formatCurrency(item.purchasePrice)}</td> : null}
                        <td>{formatCurrency(item.sellingPrice)}</td>
                        <td>{item.quantity}</td>
                      <td>{item.supplier}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "cybercafe" && (
          <section className="panel-card">
            <div className="panel-header">
              <div>
                <h2>Cybercafe</h2>
                <p className="hero-copy">Enregistrez les connexions vendues sans les melanger aux factures de papeterie.</p>
              </div>
              <div className="panel-header-actions">
                <input ref={mikhmonFileInputRef} type="file" accept=".csv,text/csv" hidden onChange={handleMikhmonFileImport} />
                <button className="ghost-btn success" type="button" onClick={() => mikhmonFileInputRef.current?.click()}>
                  Importer rapport Mikhmon
                </button>
                {canCreateSales ? <button className="primary-btn" type="button" onClick={openCybercafeSaleModal}>Nouvelle recette</button> : null}
              </div>
            </div>
            <div className="cybercafe-report-tools">
              <label>Du<input type="date" value={cybercafeReportStart} onChange={(event) => setCybercafeReportStart(event.target.value)} /></label>
              <label>Au<input type="date" value={cybercafeReportEnd} onChange={(event) => setCybercafeReportEnd(event.target.value)} /></label>
              <button className="ghost-btn" type="button" onClick={() => { setCybercafeReportStart(toInputDateValue(startOfMonth(new Date()))); setCybercafeReportEnd(toInputDateValue(new Date())); }}>Mois en cours</button>
              <button className="ghost-btn" type="button" onClick={() => { setCybercafeReportStart(""); setCybercafeReportEnd(""); }}>Tout l'historique</button>
              <label className="cybercafe-email-field">E-mail du responsable {isSuperAdmin ? "(modifiable)" : "(lecture seule)"}<input type="email" value={cybercafeReportEmail} onChange={(event) => updateCybercafeReportEmail(event.target.value)} readOnly={!isSuperAdmin} aria-readonly={!isSuperAdmin} /></label>
              <button className="ghost-btn success" type="button" onClick={sendCybercafeReportByEmail}>Envoyer le resume</button>
            </div>
            <div className="sales-summary compact-summary">
              <div className="sales-indicator neutral"><span>Recettes enregistrees</span><strong>{filteredCybercafeSales.length}</strong></div>
              <div className="sales-indicator success"><span>Montant total cybercafe</span><strong>{formatCurrency(cybercafeCashTotal)}</strong></div>
              <div className="sales-indicator neutral"><span>Jours de caisse saisis</span><strong>{new Set(filteredCybercafeSales.map((sale) => sale.date)).size}</strong></div>
              <div className="sales-indicator neutral"><span>Tickets Mikhmon importes</span><strong>{filteredMikhmonSales.length}</strong></div>
              <div className="sales-indicator success"><span>Total Mikhmon</span><strong>{formatCurrency(cybercafeAnalysis.total)}</strong></div>
              <div className={`sales-indicator ${cybercafeDifference === 0 ? "success" : "warning"}`}><span>Ecart Mikhmon / caisse</span><strong>{formatCurrency(cybercafeDifference)}</strong></div>
            </div>
            <div className={`cybercafe-conclusion ${cybercafeDifference === 0 ? "balanced" : ""}`}>
              <strong>Lecture automatique</strong>
              <p>{cybercafeConclusion}</p>
            </div>
            {filteredMikhmonSales.length > 0 ? (
              <div className="cybercafe-analysis-grid">
                <article className="cybercafe-analysis-card">
                  <div className="cybercafe-analysis-heading"><h3>Ventes journalieres</h3><span>Selon Mikhmon</span></div>
                  <div className="cybercafe-bar-chart" aria-label="Ventes Mikhmon par jour">
                    {cybercafeAnalysis.daily.map((day) => {
                      const height = cybercafeAnalysis.maxDaily ? Math.max((day.amount / cybercafeAnalysis.maxDaily) * 100, 10) : 10;
                      return <div className="cybercafe-bar-wrap" key={day.date}><strong>{formatCurrency(day.amount)}</strong><div className="cybercafe-bar" style={{ height: `${height}%` }} title={`${formatDateOnly(day.date)} : ${formatCurrency(day.amount)}`} /><span>{formatDateOnly(day.date)}</span></div>;
                    })}
                  </div>
                </article>
                <article className="cybercafe-analysis-card">
                  <div className="cybercafe-analysis-heading"><h3>Repartition par forfait</h3><span>Valeur vendue</span></div>
                  <div className="cybercafe-profile-content">
                    <div className="cybercafe-donut" style={{ background: `conic-gradient(${cybercafeProfileGradient})` }}><span>{filteredMikhmonSales.length}<small>tickets</small></span></div>
                    <div className="cybercafe-legend">{cybercafeAnalysis.profiles.map((profile, index) => <div key={profile.name}><i style={{ backgroundColor: cybercafeProfileColors[index % cybercafeProfileColors.length] }} /><span>{profile.name}</span><strong>{Math.round((profile.amount / cybercafeAnalysis.total) * 100)}%</strong></div>)}</div>
                  </div>
                </article>
                <article className="cybercafe-analysis-card">
                  <div className="cybercafe-analysis-heading"><h3>Heures les plus actives</h3><span>Nombre de tickets</span></div>
                  <div className="cybercafe-hour-chart" aria-label="Tickets Mikhmon par heure">
                    {cybercafeAnalysis.hours.map((hour) => {
                      const height = cybercafeAnalysis.maxHourly ? Math.max((hour.tickets / cybercafeAnalysis.maxHourly) * 100, 12) : 12;
                      return <div className="cybercafe-hour-wrap" key={hour.hour}><strong>{hour.tickets}</strong><div className="cybercafe-hour-bar" style={{ height: `${height}%` }} title={`${hour.hour}h : ${hour.tickets} ticket(s)`} /><span>{hour.hour}h</span></div>;
                    })}
                  </div>
                </article>
                <article className="cybercafe-analysis-card cybercafe-statistics-card">
                  <div className="cybercafe-analysis-heading"><h3>Statistiques globales</h3><span>Periode importee</span></div>
                  <dl className="cybercafe-statistics">
                    <div><dt>Total des ventes</dt><dd>{formatCurrency(cybercafeAnalysis.total)}</dd></div>
                    <div><dt>Tickets vendus</dt><dd>{filteredMikhmonSales.length}</dd></div>
                    <div><dt>Moyenne journaliere</dt><dd>{formatCurrency(cybercafeAnalysis.averageDaily)}</dd></div>
                    <div><dt>Minimum journalier</dt><dd>{cybercafeAnalysis.minimumDay ? `${formatCurrency(cybercafeAnalysis.minimumDay.amount)} - ${formatDateOnly(cybercafeAnalysis.minimumDay.date)}` : "-"}</dd></div>
                    <div><dt>Maximum journalier</dt><dd>{cybercafeAnalysis.maximumDay ? `${formatCurrency(cybercafeAnalysis.maximumDay.amount)} - ${formatDateOnly(cybercafeAnalysis.maximumDay.date)}` : "-"}</dd></div>
                  </dl>
                </article>
                <article className="cybercafe-analysis-card cybercafe-distribution-card">
                  <div className="cybercafe-analysis-heading"><h3>Distribution des tickets</h3><span>Par forfait</span></div>
                  <div className="table-wrap"><table className="sales-table"><thead><tr><th>Forfait</th><th>Tickets</th><th>Part</th><th>Total</th></tr></thead><tbody>{cybercafeAnalysis.profiles.map((profile) => <tr key={profile.name}><td>{profile.name}</td><td>{profile.tickets}</td><td>{((profile.tickets / filteredMikhmonSales.length) * 100).toFixed(1)}%</td><td className="sales-amount-cell">{formatCurrency(profile.amount)}</td></tr>)}</tbody></table></div>
                </article>
              </div>
            ) : null}
            {cybercafeDailyComparison.length > 0 ? (
              <div className="table-wrap sales-table-wrap">
                <table className="sales-table"><thead><tr><th colSpan={4}>Comparaison journaliere : caisse et Mikhmon</th></tr><tr><th>Date</th><th>Total caisse saisi</th><th>Total tickets Mikhmon</th><th>Ecart</th></tr></thead><tbody>
                  {cybercafeDailyComparison.map((day) => <tr key={day.date}><td>{formatDateOnly(day.date)}</td><td className="sales-amount-cell">{formatCurrency(day.cash)}</td><td className="sales-amount-cell">{formatCurrency(day.mikhmon)}</td><td className="sales-amount-cell">{formatCurrency(day.difference)}</td></tr>)}
                </tbody></table>
              </div>
            ) : null}
            {filteredMikhmonSales.length > 0 ? (
              <div className="table-wrap sales-table-wrap">
                <table className="sales-table"><thead><tr><th colSpan={4}>Derniers tickets importes depuis Mikhmon</th></tr><tr><th>Date / heure</th><th>Profil</th><th>Utilisateur</th><th>Montant</th></tr></thead><tbody>
                  {filteredMikhmonSales.slice(0, 10).map((ticket) => <tr key={ticket.id}><td>{ticket.date} {ticket.time}</td><td>{ticket.profile || "-"}</td><td>{ticket.username}</td><td className="sales-amount-cell">{formatCurrency(ticket.amount)}</td></tr>)}
                </tbody></table>
              </div>
            ) : null}
            <div className="section-tools">
              <input className="table-search-input" placeholder="Rechercher une date, un paiement ou une note" value={cybercafeSearch} onChange={(event) => setCybercafeSearch(event.target.value)} />
              <span className="section-count">{filteredCybercafeSales.filter((item) => normalizeText(`${item.date} ${item.paymentMethod} ${item.note}`).includes(normalizeText(cybercafeSearch))).length} resultat(s)</span>
            </div>
            {filteredCybercafeSales.length === 0 ? (
              <EmptyState title="Aucune caisse cybercafe" description="Saisissez le total reel trouve en caisse a la fin de chaque journee." />
            ) : (
              <div className="table-wrap sales-table-wrap"><table className="sales-table"><thead><tr><th>Date</th><th>Total caisse</th><th>Paiement</th><th>Enregistre par</th><th>Note</th></tr></thead><tbody>
                {filteredCybercafeSales.filter((item) => normalizeText(`${item.date} ${item.paymentMethod} ${item.note}`).includes(normalizeText(cybercafeSearch))).map((sale) => (
                  <tr key={sale.id}><td>{sale.date}</td><td className="sales-amount-cell">{formatCurrency(sale.amount)}</td><td>{sale.paymentMethod}</td><td>{sale.userName}</td><td>{sale.note || "-"}</td></tr>
                ))}
              </tbody></table></div>
            )}
          </section>
        )}

        {activeTab === "sales" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Ventes</h2>
              <div className="panel-header-actions">
                {canCreateSales ? (
                  <button className="primary-btn" type="button" onClick={openSaleModal}>
                    Nouvelle vente
                  </button>
                ) : null}
              </div>
            </div>
            <div className="sales-summary">
              <div className="sales-indicator neutral">
                <span>Ventes affichees</span>
                <strong>{salesTabRows.length}</strong>
              </div>
              <div className="sales-indicator success">
                <span>Montant total</span>
                <strong>{formatCurrency(totalSalesAmount)}</strong>
              </div>
              <div className="sales-indicator success">
                <span>Argent encaisse</span>
                <strong>{formatCurrency(salesPeriodCollected)}</strong>
              </div>
              <div className={`sales-indicator ${salesPeriodUnpaid > 0 ? "warning" : "neutral"}`}>
                <span>Ventes non payees (dettes)</span>
                <strong>{formatCurrency(salesPeriodUnpaid)}</strong>
              </div>
              <div className="sales-indicator warning">
                <span>Depenses engagees</span>
                <strong>{formatCurrency(salesPeriodExpensesTotal)}</strong>
              </div>
              <div className="sales-indicator success">
                <span>Montant net (encaisse - depenses)</span>
                <strong>{formatCurrency(salesPeriodNetAmount)}</strong>
              </div>
              <div className="sales-indicator neutral">
                <span>Lignes vendues</span>
                <strong>{totalSalesLines}</strong>
              </div>
              <div className="sales-indicator neutral">
                <span>Clients comptoir</span>
                <strong>{totalCounterSales}</strong>
              </div>
              {invoiceSeriesInfo ? (
                <div className="sales-indicator neutral">
                  <span>Prochaine reference</span>
                  <strong>{invoiceSeriesInfo.nextReference}</strong>
                </div>
              ) : null}
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par facture, client, article, date ou paiement"
                value={saleSearch}
                onChange={(event) => setSaleSearch(event.target.value)}
              />
              <div className="stock-filters sales-filters">
                <select value={salesPeriodPreset} onChange={(event) => setSalesPeriodPreset(event.target.value as SalesPeriodPreset)}>
                  <option value="all">Toutes les periodes</option>
                  <option value="today">Aujourd'hui</option>
                  <option value="7d">7 derniers jours</option>
                  <option value="30d">30 derniers jours</option>
                  <option value="90d">90 derniers jours</option>
                  <option value="month">Mois en cours</option>
                  <option value="year">Annee en cours</option>
                  <option value="custom">Periode personnalisee</option>
                </select>
                {salesPeriodPreset === "custom" ? (
                  <>
                    <input type="date" value={salesPeriodStart} onChange={(event) => setSalesPeriodStart(event.target.value)} />
                    <input type="date" value={salesPeriodEnd} onChange={(event) => setSalesPeriodEnd(event.target.value)} />
                  </>
                ) : null}
              </div>
              <span className="section-count">{salesTabRows.length} resultat(s)</span>
            </div>
            {saleError ? <p className="error-text">{saleError}</p> : null}
            {sales.length === 0 && cybercafeSales.length === 0 ? (
              <EmptyState
                title="Aucune vente enregistree"
                description="Creez une nouvelle vente pour commencer a alimenter votre historique commercial."
              />
            ) : salesTabRows.length === 0 ? (
              <EmptyState title="Aucune vente trouvee" description="Aucune vente ne correspond a votre recherche actuelle." />
            ) : (
            <div className="table-wrap sales-table-wrap">
              <table className="sales-table">
                <thead>
                  <tr>
                    <th>Facture</th>
                    <th>Client</th>
                    <th>Detail</th>
                    <th>Date</th>
                    <th>Montant</th>
                    <th>Lignes</th>
                    <th>Paiement</th>
                    <th>Statut</th>
                    <th>Dette</th>
                    <th>Consultation</th>
                  </tr>
                </thead>
                <tbody>
                  {salesTabRows.map((row) => {
                    if (row.kind === "cybercafe") {
                      const entry = row.entry;
                      return (
                        <tr key={`cybercafe-${entry.id}`}>
                          <td className="sales-reference-cell">Cybercafe</td>
                          <td>{entry.userName || "-"}</td>
                          <td className="sales-detail-cell">{describeCybercafeEntry(entry)}</td>
                          <td>{formatDateOnly(entry.date)}</td>
                          <td className="sales-amount-cell">{formatCurrency(entry.amount)}</td>
                          <td>1</td>
                          <td>{entry.paymentMethod}</td>
                          <td>
                            <span className="sales-status success">Payee</span>
                          </td>
                          <td>-</td>
                          <td>-</td>
                        </tr>
                      );
                    }
                    const sale = row.sale;
                    return (
                    <tr key={sale.id}>
                      <td className="sales-reference-cell">{sale.reference}</td>
                      <td>{sale.clientName}</td>
                      <td className="sales-detail-cell">{sale.itemsSummary || "-"}</td>
                      <td>{sale.date}</td>
                      <td className="sales-amount-cell">{formatCurrency(sale.amount)}</td>
                      <td>{sale.itemsCount}</td>
                      <td>{sale.isCredit ? "Credit" : sale.paymentMethod}</td>
                      <td>
                        <span className={`sales-status ${sale.status === "Payee" ? "success" : "warning"}`}>
                          {sale.status}
                        </span>
                      </td>
                      <td>{renderDebtStatus(sale)}</td>
                      <td>
                        <button className="ghost-btn muted" type="button" onClick={() => void handleSelectSale(sale.id)}>
                          Consulter
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}

        {activeTab === "orders" && canCreateInventory && (
          <PurchaseOrdersTab
            products={products}
            orders={purchaseOrders}
            isSuperAdmin={isSuperAdmin}
            currentUserName={currentUser?.fullName ?? ""}
            logoSrc={new URL(brandLogo, window.location.href).href}
            documentMarks={documentMarks}
            signDocuments={signDocuments}
            onSignDocumentsChange={setSignDocuments}
            onOrdersChange={setPurchaseOrders}
            onStockChange={loadData}
            showToast={showToast}
            askConfirmation={askConfirmation}
          />
        )}

        {activeTab === "proformas" && (
          <ProformasTab
            proformas={proformas}
            products={products}
            services={services}
            clients={clients}
            clientProfiles={clientProfiles}
            canPriceAndDelete={canPriceAndDeleteProformas(currentUser?.role)}
            logoSrc={new URL(brandLogo, window.location.href).href}
            documentMarks={documentMarks}
            signDocuments={signDocuments}
            onSignDocumentsChange={setSignDocuments}
            onProformasChange={setProformas}
            showToast={showToast}
            askConfirmation={askConfirmation}
          />
        )}

        {activeTab === "debts" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Dettes clients</h2>
            </div>
            <div className="sales-summary">
              <div className={`sales-indicator ${openDebts.length > 0 ? "warning" : "neutral"}`}>
                <span>Dettes en cours</span>
                <strong>{openDebts.length}</strong>
              </div>
              <div className={`sales-indicator ${totalOpenDebt > 0 ? "warning" : "neutral"}`}>
                <span>Reste a encaisser</span>
                <strong>{formatCurrency(totalOpenDebt)}</strong>
              </div>
              <div className={`sales-indicator ${overdueDebts.length > 0 ? "danger" : "neutral"}`}>
                <span>En retard</span>
                <strong>
                  {overdueDebts.length} - {formatCurrency(totalOverdueDebt)}
                </strong>
              </div>
              <div className="sales-indicator success">
                <span>Deja rembourse (versements)</span>
                <strong>{formatCurrency(totalRepaid)}</strong>
              </div>
            </div>
            {overdueDebts.length > 0 ? (
              <p className="debt-alert">
                Attention : {overdueDebts.length} client(s) n'ont pas paye a la date prevue. Pensez a les appeler.
              </p>
            ) : null}
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par client, telephone ou facture"
                value={debtSearch}
                onChange={(event) => setDebtSearch(event.target.value)}
              />
              <div className="stock-filters sales-filters">
                <select value={debtFilter} onChange={(event) => setDebtFilter(event.target.value as typeof debtFilter)}>
                  <option value="open">Dettes en cours</option>
                  <option value="overdue">En retard</option>
                  <option value="paid">Soldees</option>
                  <option value="all">Toutes les ventes a credit</option>
                </select>
              </div>
              <span className="section-count">{filteredDebts.length} resultat(s)</span>
            </div>
            {creditSales.length === 0 ? (
              <EmptyState
                title="Aucune vente a credit"
                description="Les ventes faites avec le mode de paiement Credit apparaitront ici avec ce qui reste a payer."
              />
            ) : filteredDebts.length === 0 ? (
              <EmptyState title="Aucune dette trouvee" description="Aucune vente a credit ne correspond a ce filtre." />
            ) : (
              <div className="table-wrap sales-table-wrap">
                <table className="sales-table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Telephone</th>
                      <th>Facture</th>
                      <th>Date</th>
                      <th>A payer avant</th>
                      <th>Total</th>
                      <th>Deja paye</th>
                      <th>Reste</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDebts.map((sale) => (
                      <tr key={sale.id} className={isDebtOverdue(sale.balanceDue, sale.dueDate, debtToday) ? "debt-row-overdue" : ""}>
                        <td>{sale.clientName}</td>
                        <td>{sale.clientPhone || "-"}</td>
                        <td className="sales-reference-cell">{sale.reference}</td>
                        <td>{sale.date}</td>
                        <td>{formatDayFr(sale.dueDate)}</td>
                        <td>{formatCurrency(sale.amount)}</td>
                        <td>{formatCurrency(sale.amountPaid)}</td>
                        <td>{renderDebtStatus(sale)}</td>
                        <td>
                          <div className="debt-actions">
                            {sale.balanceDue > 0 ? (
                              <button className="primary-btn" type="button" onClick={() => openDebtPayment(sale.id)}>
                                Encaisser
                              </button>
                            ) : null}
                            <button className="ghost-btn muted" type="button" onClick={() => void handleSelectSale(sale.id)}>
                              Consulter
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="panel-header debt-payments-header">
              <h2>Versements recus</h2>
            </div>
            {debtPayments.length === 0 ? (
              <EmptyState title="Aucun versement" description="Les remboursements des clients s'afficheront ici." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date et heure</th>
                      <th>Client</th>
                      <th>Facture</th>
                      <th>Montant</th>
                      <th>Mode</th>
                      <th>Recu par</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {debtPayments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{payment.date}</td>
                        <td>{payment.clientName}</td>
                        <td>{payment.saleReference}</td>
                        <td>{formatCurrency(payment.amount)}</td>
                        <td>{payment.paymentMethod}</td>
                        <td>{payment.userName || "-"}</td>
                        <td>{payment.note || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === "current-stock" && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Stock actuel</h2>
              <div className="panel-header-actions">
                {canManageInventoryCycles ? (
                  <button
                    className="ghost-btn danger"
                    type="button"
                    onClick={() =>
                      askConfirmation({
                        title: "Reinitialiser le stock apres inventaire",
                        message:
                          "Les produits resteront dans la liste, mais le stock initial, les reapprovisionnements et les ventes du cycle courant repartiront a zero. Cette action demarre un nouveau cycle d'inventaire.",
                        actionLabel: "Reinitialiser le stock",
                        tone: "danger",
                        onConfirm: () => handleResetInventoryCycle(),
                      })
                    }
                  >
                    Reinitialiser le stock
                  </button>
                ) : null}
              </div>
            </div>
            <div className="stock-summary">
              <div className="stock-indicator neutral">
                <span>Articles suivis</span>
                <strong>{filteredStockRows.length}</strong>
              </div>
              {isSuperAdmin ? (
                <div className="stock-indicator neutral">
                  <span>Valeur totale du stock (achat)</span>
                  <strong>{formatCurrency(stockValueTotal)}</strong>
                </div>
              ) : null}
              {isSuperAdmin ? (
                <div className="stock-indicator warning">
                  <span>Total depense en approvisionnement</span>
                  <strong>{formatCurrency(replenishmentSpendTotal)}</strong>
                </div>
              ) : null}
              {isSuperAdmin ? (
                <div className="stock-indicator neutral">
                  <span>Vente potentielle du stock</span>
                  <strong>{formatCurrency(stockPotentialRevenueTotal)}</strong>
                </div>
              ) : null}
              {isSuperAdmin ? (
                <div className="stock-indicator success">
                  <span>Gain potentiel apres vente</span>
                  <strong>{formatCurrency(stockPotentialMarginTotal)}</strong>
                </div>
              ) : null}
              {isSuperAdmin ? (
                <div className="stock-indicator neutral">
                  <span>Charge travailleurs / semaine</span>
                  <strong>{formatCurrency(stockWeeklyLaborCost)}</strong>
                </div>
              ) : null}
              {isSuperAdmin ? (
                <div className="stock-indicator success">
                  <span>Benefice potentiel net</span>
                  <strong>{formatCurrency(stockNetPotentialProfitTotal)}</strong>
                </div>
              ) : null}
              <div className="stock-indicator success">
                <span>Stock correct</span>
                <strong>{stockHealthyCount}</strong>
              </div>
              <div className="stock-indicator warning">
                <span>Stock faible</span>
                <strong>{stockLowCount}</strong>
              </div>
              <div className="stock-indicator danger">
                <span>Rupture</span>
                <strong>{stockZeroCount}</strong>
              </div>
            </div>
            <div className="section-tools stock-tools">
              <div className="stock-filters">
                <select value={stockCategoryFilter} onChange={(event) => setStockCategoryFilter(event.target.value)}>
                  {stockCategories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
                <select value={stockStatusFilter} onChange={(event) => setStockStatusFilter(event.target.value)}>
                  <option value="Tous">Tous les statuts</option>
                  <option value="OK">Stock correct</option>
                  <option value="Stock faible">Stock faible</option>
                  <option value="Rupture">Rupture</option>
                </select>
              </div>
              <div className="stock-tools-actions">
                <input
                  className="table-search-input"
                  placeholder="Rechercher un produit..."
                  value={stockSearch}
                  onChange={(event) => setStockSearch(event.target.value)}
                />
                {isSuperAdmin ? (
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={stockWeeklyLaborCost}
                    onChange={(event) => setStockWeeklyLaborCost(Number(event.target.value) || 0)}
                    placeholder="Travailleurs / semaine"
                  />
                ) : null}
                <button className="ghost-btn" type="button" onClick={handleExportStockCsv}>
                  Exporter CSV
                </button>
              </div>
            </div>
            {isSuperAdmin ? (
              <p className="history-maintenance-note">
                Calcul estime: benefice net = prix de vente - prix d'achat - part hebdomadaire travailleurs. Le transport
                se saisit dans Depenses et est deduit du resultat net du tableau de bord. La charge travailleurs est repartie sur les
                unites encore en stock.
              </p>
            ) : null}
            {currentStock.length === 0 ? (
              <EmptyState
                title="Aucun stock disponible"
                description="Les mouvements de stock apparaitront ici des que vous enregistrerez vos produits."
              />
            ) : filteredStockRows.length === 0 ? (
              <EmptyState title="Aucun article trouve" description="Aucun produit en stock ne correspond a votre recherche." />
            ) : (
            <div className="table-wrap stock-table-wrap">
              <table className="stock-table">
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th>Categorie</th>
                    <th>Stock initial</th>
                    <th>Reappro.</th>
                    <th>Ventes</th>
                    <th>Entrees</th>
                    <th>Stock actuel</th>
                    {isSuperAdmin ? <th>P.A. moyen</th> : null}
                    {isSuperAdmin ? <th>Valeur stock (achat)</th> : null}
                    {isSuperAdmin ? <th>Benefice net</th> : null}
                    <th>Unite</th>
                    <th>Seuil</th>
                    <th>Alerte</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStockRows.map((item) => (
                    <tr key={item.productId}>
                      <td>{item.productName}</td>
                      <td>
                        <span className="stock-category-badge">{item.category}</span>
                      </td>
                      <td>{item.initialStock}</td>
                      <td>+{item.replenishments}</td>
                      <td>-{item.salesUnits}</td>
                      <td>+{item.quantityIn}</td>
                      <td className="stock-current-cell">{item.currentStock}</td>
                      {isSuperAdmin ? <td>{formatCurrency(item.averagePurchasePrice)}</td> : null}
                      {isSuperAdmin ? <td className="stock-value-cell">{formatCurrency(item.stockValue)}</td> : null}
                      {isSuperAdmin ? (
                        <td className="stock-value-cell">
                          {formatCurrency(
                            item.currentStock *
                              (item.sellingPrice - item.averagePurchasePrice - stockLaborCostPerUnit)
                          )}
                        </td>
                      ) : null}
                      <td>{item.unit}</td>
                      <td>{item.alertThreshold}</td>
                      <td>
                        <span className={`stock-status ${item.currentStock <= 0 ? "danger" : item.currentStock <= item.alertThreshold ? "warning" : "success"}`}>
                          {item.currentStock <= 0 ? "Rupture" : item.currentStock <= item.alertThreshold ? "Stock faible" : "Correct"}
                        </span>
                      </td>
                    </tr>
                  ))}
                  <tr className="stock-total-row">
                    <td colSpan={6}>Total du stock actuel</td>
                    <td className="stock-current-cell">{stockUnitsTotal}</td>
                    {isSuperAdmin ? <td>-</td> : null}
                    {isSuperAdmin ? <td className="stock-value-cell">{formatCurrency(stockValueTotal)}</td> : null}
                    {isSuperAdmin ? <td className="stock-value-cell">{formatCurrency(stockNetPotentialProfitTotal)}</td> : null}
                    <td colSpan={isSuperAdmin ? 3 : 4}></td>
                  </tr>
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}

        {activeTab === "utilisateurs" && isSuperAdmin && (
          <DocumentMarksPanel marks={documentMarks} onMarksChange={setDocumentMarks} showToast={showToast} askConfirmation={askConfirmation} />
        )}

        {activeTab === "utilisateurs" && isSuperAdmin && (
          <ClientDocumentsPanel
            profiles={clientProfiles}
            clients={clients}
            onProfilesChange={setClientProfiles}
            showToast={showToast}
            askConfirmation={askConfirmation}
          />
        )}

        {activeTab === "utilisateurs" && isSuperAdmin && (
          <section className="panel-card">
            <div className="users-header">
              <div className="users-header-main">
                <span className="users-header-icon" aria-hidden="true">
                  Util.
                </span>
                <h2>Gestion des utilisateurs</h2>
                <span className="users-count-badge">{users.length} utilisateurs</span>
              </div>
              <div className="users-header-actions">
                <button className="ghost-btn muted" type="button" onClick={() => void loadData()}>
                  Actualiser
                </button>
                {repository.isDesktop ? (
                  <>
                <button
                  className="ghost-btn danger"
                  type="button"
                  onClick={() =>
                    askConfirmation({
                      title: "Restaurer une sauvegarde complete",
                      message:
                        "Les donnees actuelles du poste seront remplacees par celles de la sauvegarde choisie. Utilisez cette action seulement pour recuperer ou migrer un poste.",
                      actionLabel: "Restaurer la sauvegarde",
                      tone: "danger",
                      onConfirm: () => handleRestoreBackup(),
                    })
                  }
                >
                  Restaurer
                </button>
                  </>
                ) : null}
                {canManageUsers ? (
                  <button className="primary-btn" type="button" onClick={openUserModal}>
                    Ajouter un utilisateur
                  </button>
                ) : null}
              </div>
            </div>
            {userError ? <p className="error-text">{userError}</p> : null}
            {userMessage ? <p className="invoice-message">{userMessage}</p> : null}
            {users.length === 0 ? (
              <EmptyState
                title="Aucun utilisateur disponible"
                description="Ajoutez un utilisateur pour commencer a organiser votre equipe."
              />
            ) : filteredUsers.length === 0 ? (
              <EmptyState title="Aucun utilisateur trouve" description="Aucun utilisateur ne correspond a votre recherche." />
            ) : (
            <div className="table-wrap users-table-wrap">
              <table className="users-table">
                <thead>
                  <tr>
                    <th>Adresse e-mail</th>
                    <th>Role</th>
                    <th>Date de creation</th>
                    <th>Derniere connexion</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((user) => (
                    <tr key={user.id} className={!user.active ? "user-row-inactive" : ""}>
                      <td className="user-email-cell">{user.email}</td>
                      <td>
                        <span className={getRoleBadgeClass(user.role)}>{user.role}</span>
                      </td>
                      <td>{formatDateTime(user.createdAt)}</td>
                      <td>{formatDateTime(user.lastLoginAt)}</td>
                      <td>
                        <div className="users-actions">
                          <select
                            className="user-role-select"
                            value={user.role}
                            disabled={!canManageUsers}
                            onChange={(event) => void handleUserRoleChange(user.id, event.target.value as UserRole)}
                          >
                            {userRoles.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                          <button
                            className="icon-btn key"
                            type="button"
                            title={user.id === currentUser?.id ? "Changer mot de passe" : "Reinitialiser mot de passe"}
                            onClick={() => openPasswordModal(user, user.id === currentUser?.id)}
                          >
                            Cle
                          </button>
                          <button
                            className="icon-btn access"
                            type="button"
                            title="Reinitialiser acces"
                            disabled={user.active}
                            onClick={() => void handleRefreshUserAccess(user.id)}
                          >
                            Acces
                          </button>
                          <button
                            className="icon-btn danger"
                            type="button"
                            title="Supprimer"
                            disabled={user.id === currentUser?.id}
                            onClick={() =>
                              askConfirmation({
                                title: "Supprimer cet utilisateur",
                                message: `Le compte ${user.email} sera retire de la liste des utilisateurs. Cette action est irreversible.`,
                                actionLabel: "Supprimer l'utilisateur",
                                tone: "danger",
                                onConfirm: () => handleDeleteUser(user),
                              })
                            }
                          >
                            🗑
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}

        {activeTab === "history" && isSuperAdmin && (
          <section className="panel-card">
            <div className="panel-header">
              <h2>Historique</h2>
            </div>
            <div className="history-maintenance-card">
              <div className="history-maintenance-grid">
                <label>
                  Historique visible
                  <select
                    value={historyVisibilityPreset}
                    onChange={(event) => setHistoryVisibilityPreset(event.target.value as HistoryVisibilityPreset)}
                  >
                    <option value="3m">3 derniers mois</option>
                    <option value="6m">6 derniers mois</option>
                    <option value="12m">12 derniers mois</option>
                    <option value="all">Toutes les periodes</option>
                  </select>
                </label>
                <label>
                  Nettoyage des anciens logs
                  <select
                    value={String(historyCleanupPreset)}
                    onChange={(event) =>
                      setHistoryCleanupPreset(
                        event.target.value === "all" ? "all" : (Number(event.target.value) as HistoryCleanupPreset)
                      )
                    }
                  >
                    <option value="all">Supprimer tout l'historique et les logs</option>
                    <option value="6">Supprimer les logs de plus de 6 mois</option>
                    <option value="12">Supprimer les logs de plus de 12 mois</option>
                    <option value="24">Supprimer les logs de plus de 24 mois</option>
                  </select>
                </label>
                <div className="history-maintenance-actions">
                  {repository.isDesktop ? (
                  <button type="button" className="secondary-btn" onClick={handleCreateBackup}>
                    Sauvegarder avant nettoyage
                  </button>
                  ) : null}
                  <button
                    type="button"
                    className="danger-btn"
                    disabled={historyCleanupBusy}
                    onClick={() =>
                      askConfirmation({
                        title: "Nettoyer l'historique",
                        message:
                          historyCleanupPreset === "all"
                            ? "Cette action supprime definitivement tous les journaux d'activite et logs. Les ventes, depenses, produits, clients et stocks ne seront pas effaces."
                            : "Cette action supprime uniquement les journaux d'activite anciens. Les ventes, depenses, produits, clients et stocks ne seront pas effaces.",
                        actionLabel: historyCleanupPreset === "all" ? "Tout supprimer" : "Nettoyer maintenant",
                        tone: "danger",
                        onConfirm: handlePruneHistory,
                      })
                    }
                  >
                    {historyCleanupBusy
                      ? "Nettoyage..."
                      : historyCleanupPreset === "all"
                        ? "Supprimer tous les logs"
                        : "Nettoyer ancien historique"}
                  </button>
                </div>
              </div>
              <p className="history-maintenance-note">
                Conservez un historique visible plus court pour garder l'application legere. Le nettoyage agit
                seulement sur les journaux d'activite, pas sur les donnees de gestion.
              </p>
            </div>
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher par date, utilisateur, action ou details"
                value={historySearch}
                onChange={(event) => setHistorySearch(event.target.value)}
              />
              <span className="section-count">{formattedHistory.length} resultat(s)</span>
            </div>
            {activityHistory.length === 0 ? (
              <EmptyState
                title="Aucun historique disponible"
                description="Les actions importantes du systeme s'afficheront ici au fur et a mesure de l'activite."
              />
            ) : formattedHistory.length === 0 ? (
              <EmptyState title="Aucun element trouve" description="Aucune action ne correspond a votre recherche." />
            ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date et heure</th>
                    <th>Utilisateur</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {formattedHistory.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        {entry.date}
                        {entry.offline ? (
                          <span className="pill warning history-offline-pill" title="Fait sans Internet, envoye plus tard">
                            Hors ligne
                          </span>
                        ) : null}
                      </td>
                      <td>{entry.user}</td>
                      <td>{entry.formattedAction}</td>
                      <td>{entry.formattedDetails}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}
      </main>

      {activeModal === "product" ? (
        <Modal
          title={productModalMode === "edit" ? "Mettre a jour le produit" : "Nouveau produit"}
          onClose={closeModal}
        >
          <form className="modal-form modal-form-stack" onSubmit={handleSubmit}>
            <label>
              Code
              <input
                value={productModalMode === "create" ? suggestedProductCode : draft.code}
                readOnly
              />
            </label>
            <label>
              Produit
              <input
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                required
              />
            </label>
            <label>
              Categorie
              <select
                value={draft.category}
                onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}
              >
                {visibleProductCategoryOptions.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Prix achat
              <input
                type="number"
                min="0"
                step="0.01"
                value={draft.purchasePrice}
                onChange={(event) => setDraft((current) => ({ ...current, purchasePrice: Number(event.target.value) }))}
                required
              />
            </label>
            <label>
              Prix vente
              <input
                type="number"
                min="0"
                step="0.01"
                value={draft.sellingPrice}
                onChange={(event) => setDraft((current) => ({ ...current, sellingPrice: Number(event.target.value) }))}
                required
              />
            </label>
            {productModalMode === "create" ? (
              <label>
                Quantite initiale
                <input
                  type="number"
                  min="0"
                  value={draft.quantity}
                  onChange={(event) => setDraft((current) => ({ ...current, quantity: Number(event.target.value) }))}
                  required
                />
              </label>
            ) : (
              <p className="hero-copy">
                La quantite ne se modifie pas ici : utilisez Reapprovisionnements pour ajouter du stock, ou Stock initial
                pour corriger la quantite de depart.
              </p>
            )}
            <label>
              Unite
              <input
                value={draft.unit}
                onChange={(event) => setDraft((current) => ({ ...current, unit: event.target.value }))}
              />
            </label>
            <fieldset className="pack-fieldset">
              <legend>Vente en gros (facultatif)</legend>
              <p className="hero-copy">
                Pour vendre aussi par rame, boite ou paquet a un autre prix. Le stock reste compte a l'unite
                ({draft.unit || "piece"}) : vendre 1 lot retire toutes ses unites du stock.
              </p>
              <div className="pack-fields">
                <label>
                  Nom du lot
                  <input
                    value={draft.packLabel ?? ""}
                    onChange={(event) => setDraft((current) => ({ ...current, packLabel: event.target.value }))}
                    placeholder="Rame, Boite, Paquet..."
                    maxLength={40}
                  />
                </label>
                <label>
                  Unites par lot
                  <input
                    type="number"
                    min="2"
                    step="1"
                    value={draft.packSize ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, packSize: event.target.value === "" ? null : Number(event.target.value) }))
                    }
                    placeholder="100"
                  />
                </label>
                <label>
                  Prix du lot (FC)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.packPrice ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, packPrice: event.target.value === "" ? null : Number(event.target.value) }))
                    }
                    placeholder="19500"
                  />
                </label>
              </div>
              {hasPack(draft) ? (
                <p className="pack-summary">
                  {describePack(draft.packLabel, draft.packSize)} : {formatCurrency(Number(draft.packPrice))} (a l'unite :{" "}
                  {formatCurrency(Number(draft.sellingPrice))} x {draft.packSize} = {formatCurrency(Number(draft.sellingPrice) * Number(draft.packSize))})
                </p>
              ) : null}
            </fieldset>
            <label>
              Seuil alerte
              <input
                type="number"
                min="0"
                value={draft.alertThreshold}
                onChange={(event) => setDraft((current) => ({ ...current, alertThreshold: Number(event.target.value) }))}
              />
            </label>
            <label>
              Fournisseur
              <input
                value={draft.supplier}
                onChange={(event) => setDraft((current) => ({ ...current, supplier: event.target.value }))}
                required
              />
            </label>
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                {productModalMode === "edit" ? "Mettre a jour" : "Valider"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "initialStockCorrection" ? (
        (() => {
          const product = products.find((item) => item.id === initialStockCorrection.productId);
          const previous = initialStockByProduct.get(initialStockCorrection.productId) ?? 0;
          const nextQuantity = Number(initialStockCorrection.quantity);
          const nextStock = product && Number.isFinite(nextQuantity) ? product.quantity - previous + nextQuantity : null;
          return (
            <Modal title={`Corriger le stock initial${product ? ` : ${product.name}` : ""}`} onClose={closeModal}>
              <form className="modal-form modal-form-stack" onSubmit={handleInitialStockCorrectionSubmit}>
                <p className="hero-copy">
                  Stock initial enregistre : <strong>{previous}</strong> {product?.unit ?? ""} - stock actuel :{" "}
                  <strong>{product?.quantity ?? 0}</strong>
                </p>
                <label>
                  Nouvelle quantite initiale
                  <input
                    type="number"
                    min="0"
                    value={initialStockCorrection.quantity}
                    onChange={(event) => setInitialStockCorrection((current) => ({ ...current, quantity: event.target.value }))}
                    required
                  />
                </label>
                <label>
                  Motif de la correction
                  <textarea
                    rows={2}
                    value={initialStockCorrection.reason}
                    onChange={(event) => setInitialStockCorrection((current) => ({ ...current, reason: event.target.value }))}
                    placeholder="Ex : erreur de saisie, recomptage apres inventaire"
                    required
                  />
                </label>
                {nextStock !== null && nextQuantity !== previous ? (
                  <p className={nextStock < 0 ? "error-text" : "hero-copy"}>
                    Apres correction, le stock actuel passera de {product?.quantity ?? 0} a {nextStock}.
                  </p>
                ) : null}
                <div className="modal-actions">
                  <button className="ghost-btn muted" type="button" onClick={closeModal}>
                    Annuler
                  </button>
                  <button className="primary-btn" type="submit">
                    Enregistrer la correction
                  </button>
                </div>
              </form>
            </Modal>
          );
        })()
      ) : null}

      {activeModal === "service" ? (
        <Modal title={serviceModalMode === "edit" ? "Modifier le service" : "Nouveau service"} onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleServiceSubmit}>
            <label>
              Nom du service
              <input
                value={serviceDraft.name}
                onChange={(event) => setServiceDraft((current) => ({ ...current, name: event.target.value }))}
                disabled={serviceModalMode === "edit"}
                required
              />
            </label>
            <label>
              Categorie
              <input
                value={serviceDraft.category}
                onChange={(event) => setServiceDraft((current) => ({ ...current, category: event.target.value }))}
                placeholder="Ex: Impression, maintenance, numerisation..."
                required
              />
            </label>
            <label>
              Prix unitaire
              <input
                type="number"
                min="0"
                step="0.01"
                value={serviceDraft.unitPrice || ""}
                onChange={(event) => setServiceDraft((current) => ({ ...current, unitPrice: Number(event.target.value) }))}
                required
              />
            </label>
            <label>
              Description
              <textarea
                rows={3}
                value={serviceDraft.description}
                onChange={(event) => setServiceDraft((current) => ({ ...current, description: event.target.value }))}
                placeholder="Description courte du service"
              />
            </label>
            <label>
              <span>Etat</span>
              <select
                value={serviceDraft.active === false ? "inactive" : "active"}
                onChange={(event) => setServiceDraft((current) => ({ ...current, active: event.target.value === "active" }))}
              >
                <option value="active">Actif</option>
                <option value="inactive">Inactif</option>
              </select>
            </label>
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                {serviceModalMode === "edit" ? "Mettre a jour" : "Enregistrer le service"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "expense" ? (
        <Modal title="Nouvelle depense engagee" onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleExpenseSubmit}>
            <label>
              Nature de la depense
              <input
                value={expenseDraft.nature}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, nature: event.target.value }))}
                placeholder="Ex: Transport, loyer, fournitures..."
                required
              />
            </label>
            <label>
              Detail
              <input
                value={expenseDraft.detail}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, detail: event.target.value }))}
                placeholder="Resume court de la depense"
                required
              />
            </label>
            <label>
              Montant
              <input
                type="number"
                min="0"
                step="0.01"
                value={expenseDraft.amount || ""}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, amount: Number(event.target.value) }))}
                required
              />
            </label>
            <label>
              Date
              <input
                type="date"
                value={expenseDraft.date}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, date: event.target.value }))}
                required
              />
            </label>
            <label>
              Approuve par
              <input
                value={expenseDraft.approvedBy}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, approvedBy: event.target.value }))}
                placeholder="Nom de la personne qui a approuve"
                required
              />
            </label>
            <label>
              La depense sert a quoi ?
              <textarea
                rows={3}
                value={expenseDraft.purpose}
                onChange={(event) => setExpenseDraft((current) => ({ ...current, purpose: event.target.value }))}
                placeholder="Usage ou objectif de la depense"
                required
              />
            </label>
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                Enregistrer la depense
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "expenseReport" && expenseReport ? (
        <Modal
          title="Rapport complet des ventes et depenses"
          onClose={closeModal}
          size="large"
          backdropClassName="printable-expense-backdrop"
        >
          <div className="confirm-stack expense-report-sheet">
            <div className="expense-report-header">
              <div>
                <p className="expense-report-kicker">Rapport financier</p>
                <h3>Rapport complet des ventes et depenses</h3>
                <p className="expense-report-subtitle">
                  Document de synthese pour lecture a l'ecran, impression papier ou export PDF.
                </p>
                <p className="expense-report-subtitle">Periode analysee: {expenseReport.periodLabel}</p>
              </div>
              <div className="expense-report-meta">
                <span>Genere le {expenseReportGeneratedAt}</span>
                <span>Par {currentUser?.fullName ?? "Utilisateur"}</span>
              </div>
            </div>

            <div className="sales-summary compact-summary expense-report-summary">
              <div className="sales-indicator success">
                <span>Montant total vendu</span>
                <strong>{formatCurrency(expenseReport.totalSalesAmount)}</strong>
              </div>
              <div className="sales-indicator success">
                <span>Argent encaisse</span>
                <strong>{formatCurrency(expenseReport.collectedAmount)}</strong>
              </div>
              <div className={`sales-indicator ${expenseReport.periodUnpaidAmount > 0 ? "warning" : "neutral"}`}>
                <span>Ventes de la periode non payees</span>
                <strong>{formatCurrency(expenseReport.periodUnpaidAmount)}</strong>
              </div>
              <div className={`sales-indicator ${expenseReport.overdueDebtCount > 0 ? "danger" : expenseReport.outstandingDebtTotal > 0 ? "warning" : "neutral"}`}>
                <span>Dettes clients en cours</span>
                <strong>{formatCurrency(expenseReport.outstandingDebtTotal)}</strong>
              </div>
              <div className="sales-indicator warning">
                <span>Total des depenses</span>
                <strong>{formatCurrency(expenseReport.totalExpensesAmount)}</strong>
              </div>
              <div className="sales-indicator neutral">
                <span>Solde (encaisse - depenses)</span>
                <strong>{formatCurrency(expenseReport.netBalance)}</strong>
              </div>
            </div>
            {expenseReport.overdueDebtCount > 0 ? (
              <p className="debt-alert">
                Attention : {expenseReport.overdueDebtCount} dette(s) en retard pour {formatCurrency(expenseReport.overdueDebtTotal)}.
              </p>
            ) : null}

            <section className="expense-report-callout">
              <h4>Lecture rapide</h4>
              <p>
                {expenseReport.netBalance >= 0
                  ? `L'argent encaisse couvre les depenses avec un solde positif de ${formatCurrency(expenseReport.netBalance)}.`
                  : `Les depenses depassent l'argent encaisse de ${formatCurrency(Math.abs(expenseReport.netBalance))}.`}
              </p>
              <div className="expense-report-highlights">
                <div className="expense-report-highlight">
                  <span>Produit le plus vendeur</span>
                  <strong>{expenseReportTopProduct ? expenseReportTopProduct.productName : "Aucun produit"}</strong>
                  <small>
                    {expenseReportTopProduct
                      ? `${expenseReportTopProduct.quantity} unite(s) - ${formatCurrency(expenseReportTopProduct.amount)}`
                      : "Aucune vente detaillee"}
                  </small>
                </div>
                <div className="expense-report-highlight">
                  <span>Service dominant</span>
                  <strong>{expenseReportTopCategory ? expenseReportTopCategory.category : "Aucun service"}</strong>
                  <small>
                    {expenseReportTopCategory
                      ? `${expenseReportTopCategory.quantity} unite(s) - ${formatCurrency(expenseReportTopCategory.amount)}`
                      : "Aucune repartition disponible"}
                  </small>
                </div>
                <div className="expense-report-highlight">
                  <span>Nombre de depenses</span>
                  <strong>{expenseReport.expenseCount}</strong>
                  <small>
                    {expenseReport.expenseCount > 0
                      ? `Depense moyenne: ${formatCurrency(expenseReport.totalExpensesAmount / expenseReport.expenseCount)}`
                      : "Aucune depense enregistree"}
                  </small>
                </div>
              </div>
            </section>

            <section className="expense-report-section">
              <div className="expense-report-section-header">
                <h4>Dettes clients en cours</h4>
                <p>Ventes a credit pas encore payees entierement, a la date du rapport.</p>
              </div>
              {expenseReport.debtLines.length === 0 ? (
                <p className="hero-copy">Aucune dette client en cours.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Client</th>
                        <th>Telephone</th>
                        <th>Facture</th>
                        <th>Date</th>
                        <th>A payer avant</th>
                        <th>Reste a payer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenseReport.debtLines.map((line) => (
                        <tr key={line.reference} className={line.overdue ? "debt-row-overdue" : ""}>
                          <td>{line.clientName}</td>
                          <td>{line.clientPhone || "-"}</td>
                          <td>{line.reference}</td>
                          <td>{line.date}</td>
                          <td>{formatDayFr(line.dueDate)}</td>
                          <td>
                            {renderDebtStatus({ isCredit: true, balanceDue: line.balanceDue, dueDate: line.dueDate })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="expense-report-section">
              <div className="expense-report-section-header">
                <div>
                  <h4>Resume et interpretation</h4>
                  <p>Commentaires automatiques pour faciliter la lecture du rapport.</p>
                </div>
              </div>
              <div className="expense-report-callout">
                {expenseReport.insights.map((insight, index) => (
                  <p key={`${index}-${insight}`}>{insight}</p>
                ))}
              </div>
            </section>

            <section className={`expense-report-conclusion ${expenseReport.conclusionTone}`}>
              <span>Conclusion finale</span>
              <strong>{expenseReport.conclusion}</strong>
            </section>

            <section className="expense-report-section">
              <div className="expense-report-section-header">
                <div>
                  <h4>Ventes par produit</h4>
                  <p>Quels produits ont genere le plus de chiffre d'affaires.</p>
                </div>
              </div>
              <div className="table-wrap modal-table-wrap">
                <table className="expense-report-table">
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Categorie</th>
                      <th>Quantite vendue</th>
                      <th>Montant vendu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseReport.productLines.map((line) => (
                      <tr key={line.productId}>
                        <td>{line.productName}</td>
                        <td>{line.category}</td>
                        <td>{line.quantity}</td>
                        <td>{formatCurrency(line.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="expense-report-section">
              <div className="expense-report-section-header">
                <div>
                  <h4>Repartition par categorie</h4>
                  <p>Vue detaillee des services et activites vendus.</p>
                </div>
              </div>
              <div className="table-wrap modal-table-wrap">
                <table className="expense-report-table">
                  <thead>
                    <tr>
                      <th>Service / activite</th>
                      <th>Quantite totale</th>
                      <th>Total genere</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseReport.serviceLines.map((line) => (
                      <tr key={line.category}>
                        <td>{line.category}</td>
                        <td>{line.quantity}</td>
                        <td>{formatCurrency(line.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="expense-report-section">
              <div className="expense-report-section-header">
                <div>
                  <h4>Journal des depenses</h4>
                  <p>Liste detaillee des depenses qui impactent le resultat.</p>
                </div>
              </div>
              <div className="table-wrap modal-table-wrap">
                <table className="expense-report-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Nature</th>
                      <th>Detail</th>
                      <th>Montant</th>
                      <th>Utilisateur</th>
                      <th>Approuve par</th>
                      <th>Usage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseReport.expenseItems.map((item) => (
                      <tr key={item.id}>
                        <td>{item.date}</td>
                        <td>{item.nature}</td>
                        <td>{item.detail}</td>
                        <td>{formatCurrency(item.amount)}</td>
                        <td>{item.requestedBy}</td>
                        <td>{item.approvedBy}</td>
                        <td>{item.purpose}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="modal-actions expense-report-actions">
              {repository.isDesktop ? (
              <button className="ghost-btn" type="button" onClick={() => void handleExportExpenseReportPdf()}>
                Exporter PDF
              </button>
              ) : null}
              <button className="ghost-btn" type="button" onClick={handlePrintExpenseReport}>
                Imprimer
              </button>
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Fermer
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {activeModal === "replenishment" ? (
        <Modal title="Nouvel approvisionnement" onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleReplenishmentSubmit}>
            <label>
              Produit
              <select
                value={replenishmentDraft.productId}
                onChange={(event) => {
                  const productId = Number(event.target.value);
                  const selectedProduct = products.find((item) => item.id === productId);
                  setReplenishmentDraft((current) => ({
                    ...current,
                    productId,
                    purchasePrice: selectedProduct?.purchasePrice ?? current.purchasePrice,
                    sellingPrice: selectedProduct?.sellingPrice ?? current.sellingPrice,
                    supplier: selectedProduct?.supplier ?? current.supplier,
                  }));
                }}
                required
              >
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Quantite a approvisionner
              <input
                type="number"
                min="1"
                value={replenishmentDraft.quantity}
                onChange={(event) =>
                  setReplenishmentDraft((current) => ({
                    ...current,
                    quantity: event.target.value === "" ? "" : Number(event.target.value),
                  }))
                }
                required
              />
            </label>
            <label>
              LOT commande
              <input
                value={replenishmentDraft.lotNumber}
                onChange={(event) => setReplenishmentDraft((current) => ({ ...current, lotNumber: event.target.value.toUpperCase() }))}
                placeholder="Ex: LOT-20261014-001"
                required
              />
              <small>Numero genere automatiquement, modifiable si necessaire.</small>
            </label>
            {isSuperAdmin ? (
              <>
                <label>
                  Prix d'achat
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={replenishmentDraft.purchasePrice}
                    onChange={(event) =>
                      setReplenishmentDraft((current) => ({ ...current, purchasePrice: Number(event.target.value) }))
                    }
                    required
                  />
                </label>
              </>
            ) : null}
            <label>
              Prix de vente
              <input
                type="number"
                min="0"
                step="0.01"
                value={replenishmentDraft.sellingPrice}
                onChange={(event) =>
                  setReplenishmentDraft((current) => ({ ...current, sellingPrice: Number(event.target.value) }))
                }
                required
              />
            </label>
            <label>
              Fournisseur
              <input
                value={replenishmentDraft.supplier}
                onChange={(event) => setReplenishmentDraft((current) => ({ ...current, supplier: event.target.value }))}
                required
              />
            </label>
            <label>
              Date d'approvisionnement
              <input value={new Date().toLocaleDateString("fr-FR")} readOnly />
            </label>
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                Enregistrer l'approvisionnement
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "cybercafeSale" ? (
        <Modal title="Total journalier de caisse Cybercafe" onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleCybercafeSaleSubmit}>
            <p className="hero-copy">Saisissez uniquement le total reel trouve en caisse. Les tickets et leurs tarifs seront analyses depuis le fichier Mikhmon importe.</p>
            <label>Montant total de caisse (FC)<input type="number" min="1" step="0.01" value={cybercafeSaleDraft.amount || ""} onChange={(event) => setCybercafeSaleDraft((current) => ({ ...current, amount: Number(event.target.value) || 0 }))} required /></label>
            <label>Date<input type="date" value={cybercafeSaleDraft.date} onChange={(event) => setCybercafeSaleDraft((current) => ({ ...current, date: event.target.value }))} required /></label>
            <label>Mode de paiement<select value={cybercafeSaleDraft.paymentMethod} onChange={(event) => setCybercafeSaleDraft((current) => ({ ...current, paymentMethod: event.target.value }))}><option>Especes</option><option>Mobile Money</option><option>Virement</option></select></label>
            <label>Observation (optionnel)<textarea rows={2} value={cybercafeSaleDraft.note} onChange={(event) => setCybercafeSaleDraft((current) => ({ ...current, note: event.target.value }))} placeholder="Ex: Total compte en fin de journee" /></label>
            <div className="sales-total-card"><span>Total de caisse a enregistrer</span><strong>{formatCurrency(cybercafeSaleDraft.amount ?? 0)}</strong></div>
            <div className="modal-actions"><button className="ghost-btn muted" type="button" onClick={closeModal}>Annuler</button><button className="primary-btn" type="submit">Enregistrer le total</button></div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "sale" ? (
        <Modal title="Nouvelle facture de vente" onClose={closeModal}>
          <form className="sales-form-modern" onSubmit={handleSaleSubmit}>
            <div className="sales-form-row">
              <label>
                Nom du client
                <input
                  value={saleClientName}
                  onChange={(event) => setSaleClientName(event.target.value)}
                  placeholder={isCreditSaleDraft ? "Nom du client (obligatoire pour le credit)" : "Client comptoir"}
                  required={isCreditSaleDraft}
                  list="sale-client-names"
                  maxLength={120}
                  autoComplete="off"
                />
                <datalist id="sale-client-names">
                  {clients.map((client) => (
                    <option key={client.id} value={client.name} />
                  ))}
                </datalist>
              </label>
              <label>
                Date
                <input
                  type="date"
                  value={saleDateDraft}
                  max={toLocalDay()}
                  onChange={(event) => setSaleDateDraft(event.target.value)}
                  required
                />
              </label>
            </div>

            <label>
              Mode de paiement
              <select
                value={saleDraft.paymentMethod}
                onChange={(event) => setSaleDraft((current) => ({ ...current, paymentMethod: event.target.value }))}
              >
                <option>Especes</option>
                <option>Mobile Money</option>
                <option>Virement</option>
                {canSellCredit ? <option value={CREDIT_PAYMENT_METHOD}>Credit (le client paie plus tard)</option> : null}
              </select>
            </label>

            {isCreditSaleDraft ? (
              <div className="sales-credit-box">
                <p className="sales-modern-label">Vente a credit</p>
                <div className="sales-form-row">
                  <label>
                    Telephone du client
                    <input
                      value={saleCreditDraft.phone}
                      onChange={(event) => setSaleCreditDraft((current) => ({ ...current, phone: event.target.value }))}
                      placeholder="+243 ..."
                      inputMode="tel"
                      maxLength={30}
                      required
                    />
                  </label>
                  <label>
                    Acompte paye maintenant (FC)
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={saleCreditDraft.amountPaid}
                      onChange={(event) => setSaleCreditDraft((current) => ({ ...current, amountPaid: event.target.value }))}
                      placeholder="0"
                    />
                  </label>
                  <label>
                    A payer avant le
                    <input
                      type="date"
                      min={toLocalDay()}
                      value={saleCreditDraft.dueDate}
                      onChange={(event) => setSaleCreditDraft((current) => ({ ...current, dueDate: event.target.value }))}
                      required
                    />
                  </label>
                </div>
                <p className="sales-credit-summary">
                  Reste a payer par le client :{" "}
                  <strong>{formatCurrency(Math.max(0, roundMoney(salePreviewTotal - Number(saleCreditDraft.amountPaid || 0))))}</strong>
                </p>
              </div>
            ) : null}

            <div className="sales-modern-products">
              <p className="sales-modern-label">Produits achetes</p>
              {products.length === 0 ? <p className="hero-copy">Aucun produit en stock. Tu peux tout de meme facturer uniquement des services.</p> : null}
              {products.length > 0 && saleDraft.items.length === 0 ? <p className="hero-copy">Aucun produit ajoute. Cette facture peut contenir uniquement un ou plusieurs services.</p> : null}
              {saleDraft.items.map((line, index) => {
                const selectedProduct = products.find((item) => item.id === line.productId);
                const requestedQuantity = requestedProductQuantities.get(line.productId) ?? 0;
                const hasInsufficientStock = selectedProduct ? requestedQuantity > selectedProduct.quantity : false;

                return (
                  <div className={`sales-line-card ${hasInsufficientStock ? "insufficient" : ""}`} key={`${line.productId}-${index}`}>
                    <div className="sales-line-main">
                      <select
                        value={line.productId}
                        onChange={(event) => updateSaleLine(index, { productId: Number(event.target.value), saleUnit: "unit" })}
                      >
                        {products.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({item.unit})
                          </option>
                        ))}
                      </select>
                      {selectedProduct && hasPack(selectedProduct) ? (
                        <select
                          className="sales-unit-select"
                          value={line.saleUnit === "pack" ? "pack" : "unit"}
                          onChange={(event) => updateSaleLine(index, { saleUnit: event.target.value === "pack" ? "pack" : "unit" })}
                          title="Vendre a l'unite ou par lot"
                        >
                          <option value="unit">A l'unite ({selectedProduct.unit})</option>
                          <option value="pack">{describePack(selectedProduct.packLabel, selectedProduct.packSize)}</option>
                        </select>
                      ) : null}
                      <input
                        className="sales-qty-input"
                        type="number"
                        min="1"
                        placeholder="Qte"
                        value={line.quantity}
                        onChange={(event) => updateSaleLine(index, { quantity: Number(event.target.value) })}
                      />
                      <button className="icon-btn delete" type="button" title="Retirer le produit" onClick={() => removeSaleLine(index)}>
                        Retirer
                      </button>
                    </div>
                    <div className="sales-line-meta">
                      <span>
                        {line.saleUnit === "pack" && selectedProduct && hasPack(selectedProduct)
                          ? `${formatCurrency(Number(selectedProduct.packPrice))} le lot (${selectedProduct.packSize} ${selectedProduct.unit})`
                          : formatCurrency(selectedProduct?.sellingPrice ?? 0)}
                      </span>
                      <span>Stock: {selectedProduct?.quantity ?? 0} {selectedProduct?.unit ?? ""}</span>
                      {hasInsufficientStock ? (
                        <span className="sales-line-warning">
                          Stock insuffisant: demande {requestedQuantity} {selectedProduct?.unit ?? ""}, disponible {selectedProduct?.quantity ?? 0}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              <button className="sales-add-line-btn" type="button" onClick={addSaleLine} disabled={products.length === 0}>
                + Ajouter un produit
              </button>
            </div>

            <div className="sales-modern-products">
              <p className="sales-modern-label">Services effectues</p>
              {saleDraft.serviceItems.length === 0 ? (
                <p className="hero-copy">Ajoute ici les prestations comme saisie, impression, scan ou maintenance.</p>
              ) : null}
              {saleDraft.serviceItems.map((line, index) => {
                const selectedService = services.find((item) => item.id === line.serviceId);

                return (
                  <div className="sales-line-card" key={`${line.serviceId}-${index}`}>
                    <div className="sales-line-main">
                      <select
                        value={line.serviceId}
                        onChange={(event) => updateSaleServiceLine(index, { serviceId: Number(event.target.value) })}
                      >
                        {services.filter((item) => item.active).map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      <input
                        className="sales-qty-input"
                        type="number"
                        min="1"
                        placeholder="Qte"
                        value={line.quantity}
                        onChange={(event) => updateSaleServiceLine(index, { quantity: Number(event.target.value) })}
                      />
                      <button className="icon-btn delete" type="button" title="Retirer le service" onClick={() => removeSaleServiceLine(index)}>
                        Retirer
                      </button>
                    </div>
                    <div className="sales-line-meta">
                      <span>{formatCurrency(selectedService?.unitPrice ?? 0)}</span>
                      <span>{selectedService?.category ?? "Service"}</span>
                    </div>
                  </div>
                );
              })}

              <button className="sales-add-line-btn" type="button" onClick={addSaleServiceLine} disabled={services.filter((item) => item.active).length === 0}>
                + Ajouter un service
              </button>
            </div>

            <div className="sales-inline-summary">
              <span>{saleUnitsTotal} unites</span>
              <span>•</span>
              <span>{saleDraft.paymentMethod}</span>
              <span>•</span>
              <strong>{formatCurrency(salePreviewTotal)} total</strong>
            </div>

            {saleError ? <p className="error-text">{saleError}</p> : null}
            {saleHasInsufficientStock ? <p className="error-text">Stock insuffisant sur un ou plusieurs produits. La vente ne peut pas etre validee.</p> : null}
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit" disabled={saleHasInsufficientStock}>
                Enregistrer et preparer la facture
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "user" ? (
        <Modal title="Nouvel utilisateur" onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleUserSubmit}>
            <label>
              Nom complet
              <input
                value={userDraft.fullName}
                onChange={(event) => setUserDraft((current) => ({ ...current, fullName: event.target.value }))}
                required
              />
            </label>
            <label>
              Nom d'utilisateur
              <input
                value={userDraft.username}
                onChange={(event) => setUserDraft((current) => ({ ...current, username: event.target.value }))}
                required
              />
            </label>
            <label>
              Adresse e-mail
              <input
                type="email"
                value={userDraft.email}
                onChange={(event) => setUserDraft((current) => ({ ...current, email: event.target.value }))}
                required
              />
            </label>
            <label>
              Mot de passe initial
              <input
                type="password"
                value={userDraft.password}
                onChange={(event) => setUserDraft((current) => ({ ...current, password: event.target.value }))}
                minLength={6}
                required
              />
            </label>
            <label>
              Role
              <select
                value={userDraft.role}
                onChange={(event) => setUserDraft((current) => ({ ...current, role: event.target.value as UserRole }))}
              >
                {userRoles.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                Enregistrer
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "password" && passwordModalState ? (
        <Modal title={passwordModalState.title} onClose={closeModal}>
          <form className="modal-form modal-form-stack" onSubmit={handleChangePassword}>
            {passwordModalState.requireCurrentPassword ? (
              <label>
                Mot de passe actuel
                <input
                  type="password"
                  value={passwordDraft.currentPassword}
                  onChange={(event) => setPasswordDraft((current) => ({ ...current, currentPassword: event.target.value }))}
                  autoComplete="current-password"
                  required
                />
              </label>
            ) : null}
            <label>
              Nouveau mot de passe
              <input
                type="password"
                value={passwordDraft.newPassword}
                onChange={(event) => setPasswordDraft((current) => ({ ...current, newPassword: event.target.value }))}
                autoComplete="new-password"
                minLength={6}
                required
              />
            </label>
            <label>
              Confirmer le mot de passe
              <input
                type="password"
                value={passwordDraft.confirmPassword}
                onChange={(event) => setPasswordDraft((current) => ({ ...current, confirmPassword: event.target.value }))}
                autoComplete="new-password"
                minLength={6}
                required
              />
            </label>
            {passwordError ? <p className="error-text">{passwordError}</p> : null}
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal} disabled={passwordBusy}>
                Annuler
              </button>
              <button className="primary-btn" type="submit" disabled={passwordBusy}>
                {passwordBusy ? "Mise a jour..." : "Enregistrer le mot de passe"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "debtPayment" && debtPaymentDraft && debtPaymentSale ? (
        <Modal title={`Encaisser un versement - ${debtPaymentSale.reference}`} onClose={closeModal}>
          <form className="sales-form-modern" onSubmit={(event) => void handleDebtPaymentSubmit(event)}>
            <div className="sale-credit-detail">
              <div className="sale-credit-detail-row">
                <span>Client: {debtPaymentSale.clientName}</span>
                <span>Telephone: {debtPaymentSale.clientPhone || "-"}</span>
                <span>A payer avant le: {formatDayFr(debtPaymentSale.dueDate)}</span>
              </div>
              <div className="sale-credit-detail-row">
                <span>Total: {formatCurrency(debtPaymentSale.amount)}</span>
                <span>Deja paye: {formatCurrency(debtPaymentSale.amountPaid)}</span>
                {renderDebtStatus(debtPaymentSale)}
              </div>
            </div>
            <div className="sales-form-row">
              <label>
                Montant recu (FC)
                <input
                  type="number"
                  min={0}
                  step="any"
                  max={debtPaymentSale.balanceDue}
                  value={debtPaymentDraft.amount}
                  onChange={(event) => setDebtPaymentDraft((current) => (current ? { ...current, amount: event.target.value } : current))}
                  required
                  autoFocus
                />
              </label>
              <label>
                Mode de paiement
                <select
                  value={debtPaymentDraft.paymentMethod}
                  onChange={(event) => setDebtPaymentDraft((current) => (current ? { ...current, paymentMethod: event.target.value } : current))}
                >
                  <option>Especes</option>
                  <option>Mobile Money</option>
                  <option>Virement</option>
                </select>
              </label>
            </div>
            <button
              className="ghost-btn"
              type="button"
              onClick={() => setDebtPaymentDraft((current) => (current ? { ...current, amount: String(debtPaymentSale.balanceDue) } : current))}
            >
              Le client paie tout le reste ({formatCurrency(debtPaymentSale.balanceDue)})
            </button>
            <label>
              Note (facultatif)
              <input
                value={debtPaymentDraft.note}
                onChange={(event) => setDebtPaymentDraft((current) => (current ? { ...current, note: event.target.value } : current))}
                maxLength={200}
              />
            </label>
            {debtPaymentError ? <p className="error-text">{debtPaymentError}</p> : null}
            <div className="sales-modern-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Annuler
              </button>
              <button className="primary-btn" type="submit">
                Enregistrer le versement
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {activeModal === "saleDetail" && selectedSaleDetail ? (
        <Modal title={`Details de la facture ${selectedSaleDetail.reference}`} onClose={closeModal} size="large">
            <div className="sale-detail-card modal-detail-card">
              <div className="invoice-header">
                <div className="invoice-logo-shell">
                  <img className="invoice-logo" src={brandLogo} alt={COMPANY_NAME} />
                </div>
                <div className="invoice-copy">
                  <h2>Details de la facture {selectedSaleDetail.reference}</h2>
                  <p className="invoice-subtitle">{COMPANY_NAME}</p>
                </div>
              </div>
            <div className="sale-detail-meta">
              <span>Client: {selectedSaleDetail.clientName}</span>
              <span>Date: {selectedSaleDetail.date}</span>
              <span>Paiement: {paymentMethodLabel(selectedSaleDetail.paymentMethod)}</span>
              <span>Total: {formatCurrency(selectedSaleDetail.amount)}</span>
            </div>
            {describeCompanyInfoChanges(selectedSaleDetail.clientName, clientProfiles) ? (
              <p className="orders-help client-docs-note">
                Pour ce client : {describeCompanyInfoChanges(selectedSaleDetail.clientName, clientProfiles)}.
              </p>
            ) : null}
            {selectedSaleDetail.isCredit ? (
              <div className="sale-credit-detail">
                <div className="sale-credit-detail-row">
                  <span>Telephone: {selectedSaleDetail.clientPhone || "-"}</span>
                  <span>Deja paye: {formatCurrency(selectedSaleDetail.amountPaid)}</span>
                  <span>A payer avant le: {formatDayFr(selectedSaleDetail.dueDate)}</span>
                  {renderDebtStatus(selectedSaleDetail)}
                  {selectedSaleDetail.balanceDue > 0 ? (
                    <button className="primary-btn" type="button" onClick={() => openDebtPayment(selectedSaleDetail.id)}>
                      Encaisser un versement
                    </button>
                  ) : null}
                </div>
                {selectedSaleDetail.payments.length > 0 ? (
                  <ul className="sale-credit-payments">
                    {selectedSaleDetail.payments.map((payment) => (
                      <li key={payment.id}>
                        {payment.date} : {formatCurrency(payment.amount)} ({payment.paymentMethod})
                        {payment.userName ? `, recu par ${payment.userName}` : ""}
                        {payment.note ? ` - ${payment.note}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <div className="invoice-money-row">
              <label>
                Facture A4 en
                <select
                  value={invoiceMoneyDraft.currency}
                  onChange={(event) => {
                    const currency = event.target.value as DocumentCurrency;
                    setInvoiceMoneyDraft((current) => ({ ...current, currency }));
                  }}
                >
                  <option value="CDF">Francs (FC)</option>
                  <option value="USD">Dollars ($)</option>
                </select>
              </label>
              {invoiceMoneyDraft.currency === "USD" ? (
                <label>
                  Taux : 1 $ =
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={invoiceMoneyDraft.rate}
                    onChange={(event) => {
                      const rate = event.target.value;
                      setInvoiceMoneyDraft((current) => ({ ...current, rate }));
                    }}
                    placeholder="2850"
                    aria-label="Taux du dollar"
                  />
                  FC
                </label>
              ) : null}
              <small className="orders-muted">La vente reste comptee en francs. Le ticket 80 mm reste en francs.</small>
            </div>
            {documentMarks.signature ? (
              <label className="marks-check">
                <input type="checkbox" checked={signDocuments} onChange={(event) => setSignDocuments(event.target.checked)} />
                Mettre ma signature
              </label>
            ) : null}
            <div className="sales-actions-row invoice-actions-row">
              <button className="ghost-btn" type="button" onClick={() => void handlePrintInvoice()}>
                Imprimer facture A4
              </button>
              {repository.isDesktop ? (
              <button className="primary-btn" type="button" onClick={() => void handleExportInvoicePdf()}>
                Exporter PDF A4
              </button>
              ) : null}
              <button className="ghost-btn success" type="button" onClick={() => void handlePrintReceipt()}>
                Imprimer ticket 80 mm
              </button>
              {repository.isDesktop ? (
              <button className="ghost-btn" type="button" onClick={() => void handleExportReceiptPdf()}>
                Exporter ticket PDF
              </button>
              ) : null}
            </div>
            {invoiceMessage ? <p className="invoice-message">{invoiceMessage}</p> : null}
            <div className="table-wrap modal-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th>Quantite</th>
                    <th>Prix unitaire</th>
                    <th>Sous-total</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedSaleDetail.items.map((item, index) => (
                    <tr key={`${selectedSaleDetail.id}-${item.productId}-${index}`}>
                      <td>{saleLineDisplay(item).name}</td>
                      <td>{saleLineDisplay(item).quantity}</td>
                      <td>{formatCurrency(saleLineDisplay(item).unitPrice)}</td>
                      <td>{formatCurrency(item.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      ) : null}

      {activeModal === "supplyHistory" ? (
        <Modal title="Historique d'approvisionnement" onClose={closeModal} size="large">
          <div className="confirm-stack">
            <div className="section-tools">
              <input
                className="table-search-input"
                placeholder="Rechercher un produit, un fournisseur ou une date"
                value={supplyHistorySearch}
                onChange={(event) => setSupplyHistorySearch(event.target.value)}
              />
              <span className="section-count">{filteredReplenishmentHistory.length} mouvement(s)</span>
            </div>
            <div className="stock-summary compact-summary">
              <article className="stock-stat-card">
                <span className="stock-stat-title">Total approvisionne</span>
                <strong>{replenishmentHistoryUnits}</strong>
              </article>
              {canViewReplenishmentAmounts ? (
                <article className="stock-stat-card">
                  <span className="stock-stat-title">Valeur cumulee</span>
                  <strong>{formatCurrency(replenishmentHistoryAmount)}</strong>
                </article>
              ) : null}
            </div>
            {filteredReplenishmentHistory.length === 0 ? (
              <EmptyState
                title="Aucun approvisionnement trouve"
                description="Aucun mouvement d'approvisionnement ne correspond a cette recherche."
              />
            ) : (
              <div className="table-wrap modal-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Produit</th>
                      <th>LOT</th>
                      <th>Quantite</th>
                      {canViewReplenishmentAmounts ? <th>Prix d'achat</th> : null}
                      <th>Prix de vente</th>
                      <th>Fournisseur</th>
                      {canViewReplenishmentAmounts ? <th>Montant</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReplenishmentHistory.map((item) => (
                      <tr key={item.id}>
                        <td>{item.date}</td>
                        <td>{item.product}</td>
                        <td>{item.lotNumber || "-"}</td>
                        <td>{item.quantity}</td>
                        {canViewReplenishmentAmounts ? <td>{formatCurrency(item.purchasePrice)}</td> : null}
                        <td>{formatCurrency(item.sellingPrice)}</td>
                        <td>{item.supplier}</td>
                        {canViewReplenishmentAmounts ? <td>{formatCurrency(item.amount)}</td> : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-actions">
              <button className="ghost-btn muted" type="button" onClick={closeModal}>
                Fermer
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {confirmState ? (
        <Modal title={confirmState.title} onClose={() => !confirmBusy && setConfirmState(null)}>
          <div className="confirm-stack">
            <p className="confirm-text">{confirmState.message}</p>
            <div className="modal-actions">
              <button
                className="ghost-btn muted"
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState(null)}
              >
                Annuler
              </button>
              <button
                className={confirmState.tone === "danger" ? "danger-btn" : "primary-btn"}
                type="button"
                disabled={confirmBusy}
                onClick={() => void handleConfirmAction()}
              >
                {confirmBusy ? "Traitement..." : confirmState.actionLabel}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {syncSelectionState ? (
        <Modal title="Changements en attente" onClose={() => !syncBusy && setSyncSelectionState(null)}>
          <div className="confirm-stack">
            <p className="confirm-text">
              Changements faits sur ce poste et pas encore envoyes. La synchronisation recupere d'abord les changements
              des autres postes et du web, puis envoie ceux-ci, dans le bon ordre (un produit avant les ventes qui le
              contiennent).
            </p>
            <div className="sync-selection-list">
              {syncSelectionState.buckets.map((bucket) => (
                <div className="sync-selection-row" key={bucket.key}>
                  <span className="sync-selection-copy">
                    <strong>{bucket.label}</strong>
                    <small>{bucket.count} changement(s) en attente</small>
                  </span>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button
                className="ghost-btn muted"
                type="button"
                disabled={syncBusy}
                onClick={() => setSyncSelectionState(null)}
              >
                Fermer
              </button>
              <button className="primary-btn" type="button" disabled={syncBusy} onClick={() => void handleSyncNow()}>
                {syncBusy ? "Synchronisation..." : "Synchroniser maintenant"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {toast ? (
        <div className={`toast ${toast.tone}`} role="status" aria-live="polite">
          {toast.message}
        </div>
      ) : null}
    </div>
  );
}
