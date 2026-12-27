import { createClient } from "@supabase/supabase-js";
import { hasSupabaseConfig, supabase } from "./supabase";
import {
  assertDocumentMark,
  DOCUMENT_MARK_LABELS,
  DOCUMENT_MARKS_CSS,
  documentMarksHtml,
  isDocumentMarkImage,
  NO_DOCUMENT_MARKS,
} from "./document-marks";
import { documentMarksErrorMessage, syncDocumentMarks } from "./document-marks-sync";
import {
  buildProformaReference,
  canPriceAndDeleteProformas,
  normalizeProformaDraft,
  proformaReferencePrefix,
  proformaTotal,
} from "./proformas";
import { formatMoney, invoiceMoney, isDocumentCurrency, normalizeRate, rateText } from "./currency";
import { downloadOrderFile, removeOrderFiles, transferOrderFiles, uploadOrderFile } from "./order-files";
import { runRowSync } from "./row-sync-engine";
import {
  checkCorrectedStock,
  describeInitialStockCorrection,
  normalizeProductDetails,
  validateInitialStockCorrection,
} from "./initial-stock";
import { normalizeSaleClientName, resolveSaleDate, toLocalDay } from "./sale-client";
import {
  canSellOnCredit,
  computeBalanceDue,
  isCreditPaymentMethod,
  roundMoney,
  validateCreditTerms,
  validateRepaymentAmount,
  type CreditTerms,
  creditDocumentLines,
  paymentMethodLabel,
} from "./credit";
import { mergeSaleLines, normalizePackSettings, resolveSaleLine, saleLineDisplay, summarizeSaleLines, unitsRequestedByProduct } from "./packaging";
import {
  clientKey,
  companyInfoFor,
  companyInfoHtml,
  companyLegalLine,
  COMPANY_NAME,
  DEFAULT_COMPANY_INFO,
  normalizeClientDocumentProfile,
} from "./company";
import { validateSaleCancellation } from "./sale-cancel";
import { displayAuditPlatform, isNetworkErrorMessage, isOfflineAuditPlatform } from "./audit-source";
import {
  assertOrderAcceptsQuote,
  buildOrderFileStoragePath,
  buildPurchaseOrderReference,
  formatPrice,
  keptQuotedPrice,
  validateOrderFile,
  validatePurchaseOrderQuote,
  canChangePurchaseOrderStatus,
  canManagePurchaseOrders,
  formatOrderQuantity,
  isPurchaseOrderStatus,
  nextPurchaseOrderNumber,
  normalizePurchaseOrderDraft,
  PURCHASE_ORDER_STATUS_LABELS,
  purchaseOrderReferencePrefix,
  receiptLotNumber,
  roundQuantity,
  statusAfterReceipt,
  validatePurchaseOrderReceipt,
} from "./purchase-orders";
import type {
  DebtPayment,
  DebtPaymentDraft,
  SaleCancellation,
  ClientDocumentProfile,
  ClientDocumentProfileDraft,
  CompanyInfo,
  DocumentCurrency,
  DocumentMarkKind,
  DocumentMarks,
  Proforma,
  ProformaDraft,
  PurchaseOrder,
  PurchaseOrderDraft,
  PurchaseOrderFile,
  PurchaseOrderFileDraft,
  PurchaseOrderQuoteDraft,
  PurchaseOrderReceiptDraft,
  PurchaseOrderStatus,
  ActivityHistoryItem,
  AppUser,
  Client,
  ClientDraft,
  CybercafeSale,
  CybercafeSaleDraft,
  CybercafeTariff,
  CybercafeTariffDraft,
  MikhmonImportSummary,
  MikhmonSale,
  DashboardMetrics,
  DesktopSyncCredentials,
  ExpenseDraft,
  ExpenseItem,
  InvoiceSeriesInfo,
  LoginDraft,
  PasswordChangeDraft,
  InitialStockCorrectionDraft,
  InitialStockItem,
  Product,
  ProductDetailsDraft,
  ProductDraft,
  ReplenishmentImportSummary,
  Service,
  ServiceDraft,
  SaleDetail,
  SaleItemDraft,
  SaleServiceItemDraft,
  SaleDraft,
  SaleRecord,
  SyncConflictBucket,
  SyncConflictPreview,
  SyncPendingOverview,
  SyncSnapshot,
  SyncStatus,
  StockRow,
  SupplyHistoryItem,
  UserDraft,
  UserRole,
} from "../types";

const now = new Date().toISOString();
const webSessionStorageKey = "walikale-web-active-user-id";
const webDefaultPassword = "Walikale123";
const desktopSupabaseAuthRetryDelayMs = 60_000;
let desktopSupabaseSessionPromise: Promise<ReturnType<typeof getSupabaseClient>> | null = null;
let desktopSupabaseAuthBlockedUntil = 0;
let desktopSupabaseSessionEmail: string | null = null;

const webSeedProducts: Product[] = [
  {
    id: 1,
    code: "PAP-001",
    name: "Classeur",
    category: "Classement",
    purchasePrice: 4.2,
    sellingPrice: 6,
    quantity: 49,
    unit: "piece",
    alertThreshold: 10,
    supplier: "Papeterie Kivu",
    updatedAt: now,
    packLabel: null,
    packSize: null,
    packPrice: null,
  },
  {
    id: 2,
    code: "PAP-002",
    name: "Scotch transparent",
    category: "Fourniture",
    purchasePrice: 3.2,
    sellingPrice: 5,
    quantity: 20,
    unit: "piece",
    alertThreshold: 8,
    supplier: "Bureau Express",
    updatedAt: now,
    packLabel: null,
    packSize: null,
    packPrice: null,
  },
];

const webSeedServices: Service[] = [
  {
    id: 1,
    name: "Saisie de documents",
    category: "Bureautique",
    unitPrice: 2,
    description: "Saisie et mise en forme de documents",
    active: true,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 2,
    name: "Impression couleur",
    category: "Impression",
    unitPrice: 1,
    description: "Impression couleur par page",
    active: true,
    createdAt: now,
    updatedAt: now,
  },
];

const webSeedCybercafeTariffs: CybercafeTariff[] = [
  { id: 1, name: "Connexion internet 30 minutes", unitPrice: 200, active: true, createdAt: now, updatedAt: now },
  { id: 2, name: "Connexion internet 1 heure", unitPrice: 500, active: true, createdAt: now, updatedAt: now },
];

const webSeedHistory: SupplyHistoryItem[] = [
  {
    id: 1,
    date: "18/05/2026",
    product: "Classeur",
    quantity: 20,
    supplier: "Papeterie Kivu",
    purchasePrice: 4.2,
    sellingPrice: 6,
    amount: 84,
    movementType: "stock_initial",
  },
];

const webSeedActivityHistory: ActivityHistoryItem[] = [
  {
    id: 1,
    date: "18/05/2026 09:30",
    action: "Creation",
    target: "Produit #1",
    details: "Creation produit Classeur",
    user: "Marie Jeanne R.",
  },
  {
    id: 2,
    date: "18/05/2026 10:15",
    action: "Creation",
    target: "Client",
    details: "Creation client Institut Amani",
    user: "Marie Jeanne R.",
  },
  {
    id: 3,
    date: "18/05/2026 11:20",
    action: "Creation",
    target: "Vente #1",
    details: "Vente Fact-SA26-0001 avec 1 ligne(s)",
    user: "Marie Jeanne R.",
  },
];

/** Sales saved before credit existed (demo data in the browser): paid in full. */
type LegacySaleRecord = Omit<SaleRecord, "isCredit" | "amountPaid" | "balanceDue" | "dueDate" | "clientPhone" | "soldOn"> & Partial<SaleRecord>;

function withCashSaleDefaults<T extends LegacySaleRecord>(sale: T) {
  return {
    isCredit: false,
    amountPaid: sale.amount,
    balanceDue: 0,
    dueDate: null,
    clientPhone: "",
    soldOn: "",
    ...sale,
  };
}

const webSeedSales: SaleRecord[] = [
  withCashSaleDefaults({
    id: 1,
    reference: "Fact-SA26-0001",
    clientName: "Institut Amani",
    date: "18/05/2026",
    amount: 24,
    paymentMethod: "Especes",
    status: "Payee",
    itemsCount: 1,
  }),
];

const webSeedSaleDetails: SaleDetail[] = [
  {
    ...withCashSaleDefaults({ id: 1, reference: "Fact-SA26-0001", clientName: "Institut Amani", date: "18/05/2026", amount: 24, paymentMethod: "Especes", status: "Payee", itemsCount: 1 }),
    payments: [],
    id: 1,
    reference: "Fact-SA26-0001",
    clientName: "Institut Amani",
    date: "18/05/2026",
    amount: 24,
    paymentMethod: "Especes",
    status: "Payee",
    items: [
      {
        lineType: "product",
        productId: 1,
        productName: "Classeur",
        category: "Classement",
        quantity: 4,
        unitPrice: 6,
        lineTotal: 24,
      },
    ],
  },
];

const webSeedClients: Client[] = [
  { id: 1, name: "Institut Amani", phone: "+243970000001", address: "Goma", email: "contact@amani.cd", createdAt: now },
  { id: 2, name: "Groupe Horizon", phone: "+243970000002", address: "Bukavu", email: "admin@horizon.cd", createdAt: now },
];

const webSeedExpenses: ExpenseItem[] = [];

const webSeedUsers: AppUser[] = [
  {
    id: 1,
    fullName: "Marie Jeanne R.",
    username: "mjr",
    email: "mjr@lacouronne",
    role: "Administrateur",
    active: true,
    createdAt: "2026-05-02T16:41:00",
    lastLoginAt: "2026-05-08T09:32:00",
  },
  {
    id: 2,
    fullName: "Jean R.",
    username: "jr",
    email: "jr@lacouronne",
    role: "Super admin",
    active: true,
    createdAt: "2026-05-02T16:17:00",
    lastLoginAt: "2026-05-02T16:18:00",
  },
  {
    id: 3,
    fullName: "Test Employe",
    username: "test",
    email: "test@lacouronne",
    role: "Employe",
    active: true,
    createdAt: "2026-05-01T19:50:00",
    lastLoginAt: "2026-05-01T20:00:00",
  },
  {
    id: 4,
    fullName: "Roberto M.",
    username: "roberto",
    email: "roberto@lacouronne",
    role: "Super admin",
    active: true,
    createdAt: "2026-04-29T13:42:00",
    lastLoginAt: "2026-05-16T15:51:00",
  },
  {
    id: 5,
    fullName: "Admin Couronne",
    username: "admin",
    email: "admin@lacouronne.fr",
    role: "Super admin",
    active: true,
    createdAt: "2026-04-29T13:42:00",
    lastLoginAt: "2026-04-29T17:29:00",
  },
];

function getProductCategoryCode(category: string) {
  const categoryCodeMap: Record<string, string> = {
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
  const directCode = categoryCodeMap[category];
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

function buildNextProductCode(category: string, products: Array<{ code: string }>) {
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

const webUserPasswords: Record<number, string> = {
  1: webDefaultPassword,
  2: webDefaultPassword,
  3: webDefaultPassword,
  4: webDefaultPassword,
  5: webDefaultPassword,
};

type SupabaseProductRow = {
  id: number;
  code: string;
  name: string;
  category: string;
  purchase_price: number;
  selling_price: number;
  unit: string;
  alert_threshold: number;
  supplier: string;
  updated_at: string;
  pack_label?: string | null;
  pack_size?: number | null;
  pack_price?: number | null;
};

type SupabaseServiceRow = {
  id: number;
  name: string;
  category: string;
  unit_price: number;
  description: string;
  active: boolean;
  created_at: string;
  updated_at: string;
};

type SupabaseCybercafeTariffRow = {
  id: number;
  name: string;
  unit_price: number;
  active: boolean;
  created_at: string;
  updated_at: string;
};

type SupabaseCybercafeSaleRow = {
  id: number;
  tariff_id: number;
  quantity: number;
  unit_price: number;
  total_amount: number;
  sold_at: string;
  payment_method: string;
  note: string | null;
  tariff?: { name: string | null } | Array<{ name: string | null }> | null;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
};

type SupabaseMikhmonSaleRow = {
  id: number;
  sold_at: string;
  username: string;
  profile: string;
  comment: string;
  amount: number;
};

type SupabaseClientRow = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  email: string | null;
  created_at: string;
};

type SupabaseExpenseRow = {
  id: number;
  detail: string;
  nature: string;
  amount: number;
  expense_date: string;
  approved_by: string;
  purpose: string;
  user_id: number | null;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
};

type SupabaseSaleRow = {
  id: number;
  reference: string;
  invoice_currency?: string | null;
  invoice_rate?: number | null;
  sold_at: string;
  total_amount: number;
  payment_method: string;
  client_id: number | null;
  client?: { name: string | null; phone?: string | null } | Array<{ name: string | null; phone?: string | null }> | null;
  amount_paid?: number | null;
  due_date?: string | null;
};

type SupabaseDebtPaymentRow = {
  id: number;
  sale_id: number;
  amount: number;
  paid_at: string;
  payment_method: string;
  note: string | null;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
  sale?: { reference: string; client?: { name: string | null } | Array<{ name: string | null }> | null } | Array<{ reference: string; client?: { name: string | null } | Array<{ name: string | null }> | null }> | null;
};

const SUPABASE_SALE_COLUMNS = "id, reference, sold_at, total_amount, payment_method, client_id, amount_paid, due_date, client:clients(name, phone), invoice_currency, invoice_rate";

/** Credit part of a cloud sale: paid so far, still owed, status. */
function mapSupabaseSaleCredit(row: SupabaseSaleRow, repaid: number, cancellation: SaleCancellation | null) {
  const isCredit = isCreditPaymentMethod(row.payment_method);
  const total = Number(row.total_amount);
  const unpaid = isCredit ? computeBalanceDue(total, Number(row.amount_paid ?? 0), repaid) : 0;
  const balanceDue = cancellation ? 0 : unpaid;
  return {
    isCredit,
    cancellation,
    amountPaid: roundMoney(total - unpaid),
    balanceDue,
    dueDate: isCredit ? row.due_date ?? null : null,
    clientPhone: relationFirst(row.client)?.phone ?? "",
    soldOn: toLocalDay(new Date(row.sold_at)),
    status: (balanceDue > 0 ? "En attente" : "Payee") as "Payee" | "En attente",
  };
}

/** Cancelled sales by sale id. Before the migration, no sale can be cancelled: the list is empty. */
async function listSupabaseCancellations(saleId?: number): Promise<Map<number, SaleCancellation>> {
  const client = getSupabaseClient();
  const result = await fetchAllRows<{ sale_id: number; reason: string; cancelled_at: string; cancelled_by: string }>((from, to) => {
    let query = client.from("sale_cancellations").select("sale_id, reason, cancelled_at, cancelled_by");
    if (saleId !== undefined) query = query.eq("sale_id", saleId);
    return query.order("id", { ascending: false }).range(from, to);
  });
  if (result.error && /does not exist|schema cache|could not find/i.test(result.error.message ?? "")) {
    return new Map();
  }
  return new Map(
    (ensureData(result.data, result.error) as Array<{ sale_id: number; reason: string; cancelled_at: string; cancelled_by: string }>).map((row) => [
      row.sale_id,
      { reason: row.reason, date: formatFrenchDateTime(row.cancelled_at), userName: row.cancelled_by },
    ])
  );
}

function mapSupabaseDebtPayment(row: SupabaseDebtPaymentRow): DebtPayment {
  const sale = relationFirst(row.sale);
  return {
    id: row.id,
    saleId: row.sale_id,
    saleReference: sale?.reference ?? "",
    clientName: relationFirst(sale?.client)?.name ?? "Client comptoir",
    amount: Number(row.amount),
    paidAt: row.paid_at,
    paidOn: toLocalDay(new Date(row.paid_at)),
    date: formatFrenchDateTime(row.paid_at),
    paymentMethod: row.payment_method,
    note: row.note ?? "",
    userName: relationFirst(row.user)?.full_name ?? "",
  };
}

const SUPABASE_DEBT_PAYMENT_COLUMNS =
  "id, sale_id, amount, paid_at, payment_method, note, user:users(full_name), sale:sales(reference, client:clients(name))";

const SUPABASE_PAGE_SIZE = 1000;

/**
 * Reads every row. Supabase returns 1000 rows at most per request: past that, totals would silently be wrong.
 * The query must have a stable order (ending with the id).
 */
async function fetchAllRows<T>(
  query: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
): Promise<{ data: T[] | null; error: { message?: string } | null }> {
  const rows: T[] = [];
  for (;;) {
    const page = await query(rows.length, rows.length + SUPABASE_PAGE_SIZE - 1);
    if (page.error) return { data: null, error: page.error };
    const pageRows = (page.data ?? []) as T[];
    rows.push(...pageRows);
    if (pageRows.length < SUPABASE_PAGE_SIZE) return { data: rows, error: null };
  }
}

async function listSupabaseDebtPayments(saleId?: number): Promise<DebtPayment[]> {
  const client = getSupabaseClient();
  const result = await fetchAllRows<SupabaseDebtPaymentRow>((from, to) => {
    let query = client.from("debt_payments").select(SUPABASE_DEBT_PAYMENT_COLUMNS);
    if (saleId !== undefined) query = query.eq("sale_id", saleId);
    return query.order("paid_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
  });
  if (result.error && /does not exist|schema cache|could not find/i.test(result.error.message ?? "")) {
    throw new Error("Supabase n'est pas a jour pour les ventes a credit : executez database/supabase-credit-migration.sql.");
  }
  return (ensureData(result.data, result.error) as unknown as SupabaseDebtPaymentRow[]).map(mapSupabaseDebtPayment);
}

type SupabasePurchaseOrderItemRow = {
  id: number;
  product_id: number | null;
  item_name: string;
  unit: string;
  pack_label: string | null;
  pack_size: number | null;
  quantity: number;
  quantity_received: number | null;
  quoted_price: number | null;
  quoted_lot_price: number | null;
  quoted_lot_size: number | null;
  note: string | null;
  product?: { code: string | null } | Array<{ code: string | null }> | null;
};

type SupabasePurchaseOrderRow = {
  id: number;
  reference: string;
  supplier: string;
  status: string;
  note: string | null;
  created_at: string;
  sent_at: string | null;
  received_at: string | null;
  receipts_count: number | null;
  quoted_at: string | null;
  quote_note: string | null;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
  items?: SupabasePurchaseOrderItemRow[] | null;
  files?: Array<{
    id: number;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    storage_path: string;
    added_at: string;
    user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
  }> | null;
};

const SUPABASE_PURCHASE_ORDER_COLUMNS =
  "id, reference, supplier, status, note, created_at, sent_at, received_at, receipts_count, quoted_at, quote_note, user:users(full_name), " +
  "files:purchase_order_files(id, file_name, mime_type, size_bytes, storage_path, added_at, user:users(full_name)), " +
  "items:purchase_order_items(id, product_id, item_name, unit, pack_label, pack_size, quantity, quantity_received, quoted_price, quoted_lot_price, quoted_lot_size, note, product:products(code))";

const PURCHASE_ORDER_MIGRATION_HINT =
  "Supabase n'est pas a jour pour les commandes : executez database/supabase-commandes-migration.sql, database/supabase-prix-commandes-migration.sql puis database/supabase-prix-par-lot-migration.sql dans Supabase > SQL Editor.";

function mapSupabasePurchaseOrder(row: SupabasePurchaseOrderRow): PurchaseOrder {
  return {
    id: row.id,
    reference: row.reference,
    supplier: row.supplier,
    status: isPurchaseOrderStatus(row.status) ? row.status : "brouillon",
    note: row.note ?? "",
    createdAt: row.created_at,
    sentAt: row.sent_at,
    receivedAt: row.received_at,
    receiptsCount: Number(row.receipts_count ?? 0),
    userName: relationFirst(row.user)?.full_name ?? "",
    quotedAt: row.quoted_at,
    quoteNote: row.quote_note ?? "",
    files: [...(row.files ?? [])]
      .sort((left, right) => left.id - right.id)
      .map((file) => ({
        id: file.id,
        fileName: file.file_name,
        mimeType: file.mime_type,
        sizeBytes: Number(file.size_bytes),
        storagePath: file.storage_path,
        addedAt: file.added_at,
        userName: relationFirst(file.user)?.full_name ?? "",
        pendingUpload: false,
      })),
    items: [...(row.items ?? [])]
      .sort((left, right) => left.id - right.id)
      .map((item) => ({
        id: item.id,
        productId: item.product_id,
        productCode: relationFirst(item.product)?.code ?? "",
        itemName: item.item_name,
        unit: item.unit,
        packLabel: item.pack_label,
        packSize: item.pack_size,
        quantity: Number(item.quantity),
        quantityReceived: Number(item.quantity_received ?? 0),
        quotedPrice: item.quoted_price === null ? null : Number(item.quoted_price),
        quotedLotPrice: item.quoted_lot_price === null ? null : Number(item.quoted_lot_price),
        quotedLotSize: item.quoted_lot_size === null ? null : Number(item.quoted_lot_size),
        note: item.note ?? "",
      })),
  };
}

async function listSupabasePurchaseOrders(): Promise<PurchaseOrder[]> {
  const client = getSupabaseClient();
  const result = await client
    .from("purchase_orders")
    .select(SUPABASE_PURCHASE_ORDER_COLUMNS)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (result.error && /does not exist|schema cache|could not find/i.test(result.error.message)) {
    throw new Error(PURCHASE_ORDER_MIGRATION_HINT);
  }
  return (ensureData(result.data, result.error) as unknown as SupabasePurchaseOrderRow[]).map(mapSupabasePurchaseOrder);
}

type SupabaseProformaRow = {
  id: number;
  reference: string;
  currency: string | null;
  exchange_rate: number | null;
  client_name: string;
  client_phone: string | null;
  valid_until: string | null;
  note: string | null;
  created_at: string;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
  items?: Array<{
    id: number;
    product_id: number | null;
    service_id: number | null;
    item_name: string;
    unit: string;
    pack_label: string | null;
    pack_size: number | null;
    quantity: number;
    unit_price: number;
    client_code: string | null;
  }> | null;
};

async function listSupabaseProformas(): Promise<Proforma[]> {
  const result = await getSupabaseClient()
    .from("proformas")
    .select(
      "id, reference, client_name, client_phone, valid_until, note, created_at, currency, exchange_rate, user:users(full_name), " +
        "items:proforma_items(id, product_id, service_id, item_name, unit, pack_label, pack_size, quantity, unit_price, client_code)"
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (result.error && /does not exist|schema cache|could not find/i.test(result.error.message)) {
    throw new Error("Supabase n'est pas a jour pour les proformas : executez database/supabase-proformas-migration.sql dans Supabase > SQL Editor.");
  }
  return (ensureData(result.data, result.error) as unknown as SupabaseProformaRow[]).map((row) => ({
    id: row.id,
    reference: row.reference,
    clientName: row.client_name,
    clientPhone: row.client_phone ?? "",
    validUntil: row.valid_until,
    currency: row.currency === "USD" ? "USD" : "CDF",
    exchangeRate: row.exchange_rate === null ? null : Number(row.exchange_rate),
    note: row.note ?? "",
    createdAt: row.created_at,
    userName: relationFirst(row.user)?.full_name ?? "",
    items: [...(row.items ?? [])]
      .sort((left, right) => left.id - right.id)
      .map((item) => ({
        id: item.id,
        productId: item.product_id,
        productCode: item.client_code ?? "",
        serviceId: item.service_id,
        itemName: item.item_name,
        unit: item.unit,
        packLabel: item.pack_label,
        packSize: item.pack_size,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unit_price),
      })),
  }));
}

async function getSupabasePurchaseOrder(orderId: number) {
  const order = (await listSupabasePurchaseOrders()).find((entry) => entry.id === orderId);
  if (!order) {
    throw new Error("Bon de commande introuvable. Il a peut-etre ete supprime sur un autre poste.");
  }
  return order;
}

async function requireSupabasePurchaseOrderAccess() {
  const profile = await getSupabaseSessionProfile();
  if (!canManagePurchaseOrders(profile?.role)) {
    throw new Error("Votre profil ne permet pas de gerer les commandes.");
  }
  return profile;
}

/** Sum of repayments per sale. */
function sumRepaymentsBySale(payments: Array<{ saleId: number; amount: number }>) {
  const totals = new Map<number, number>();
  payments.forEach((payment) => totals.set(payment.saleId, (totals.get(payment.saleId) ?? 0) + payment.amount));
  return totals;
}

type SupabaseSaleItemRow = {
  sale_id: number;
  product_id: number;
  quantity: number;
  unit_price: number;
  line_total: number;
  pack_label?: string | null;
  pack_count?: number | null;
  pack_size?: number | null;
  product?: { name: string | null } | Array<{ name: string | null }> | null;
};

type SupabaseSaleServiceItemRow = {
  sale_id: number;
  service_id: number;
  quantity: number;
  unit_price: number;
  line_total: number;
  service?: { name: string | null; category: string | null } | Array<{ name: string | null; category: string | null }> | null;
};

type SupabaseStockRow = {
  product_id: number;
  product_name: string;
  quantity_in: number;
  quantity_out: number;
  current_stock: number;
  alert_threshold: number;
};

type SupabaseHistoryRow = {
  id: number;
  movement_type: "stock_initial" | "reapprovisionnement" | "vente";
  quantity: number;
  movement_date: string;
  source_table: string;
  source_id: number | null;
  product_id: number;
  product?:
    | { name: string | null; supplier: string | null; selling_price: number | null; purchase_price: number | null }
    | Array<{ name: string | null; supplier: string | null; selling_price: number | null; purchase_price: number | null }>
    | null;
  user_id?: number | null;
};

type SupabaseReplenishmentRow = {
  id: number;
  lot_number: string | null;
  transport_total: number | null;
};

type SupabaseAuditLogRow = {
  id: number;
  action: string;
  target_table: string;
  target_id: number | null;
  details: string | null;
  created_at: string;
  user_id: number | null;
  actor_name: string | null;
  actor_username: string | null;
  source_device: string | null;
  source_platform: string | null;
  user?: { full_name: string | null } | Array<{ full_name: string | null }> | null;
};

type SupabaseUserRow = {
  id: number;
  auth_user_id: string | null;
  full_name: string;
  username: string;
  email: string | null;
  role: UserRole;
  active: boolean;
  created_at: string;
  last_login_at: string | null;
};

type SupabaseInvoiceSequenceRow = {
  current_year: number;
  series_index: number;
  next_number: number;
};

type SupabaseInventoryCycleRow = {
  id: number;
};

const WEB_DEVICE_CODE = "W";

const webSeedInvoiceSeries: InvoiceSeriesInfo = {
  seriesLabel: "A",
  year: 2026,
  yearCode: "26",
  nextNumber: 2,
  nextReference: "Fact-SA26-W-0002",
  lastReference: "Fact-SA26-W-0001",
  deviceCode: WEB_DEVICE_CODE,
};

function persistWebUsers(users: AppUser[]) {
  localStorage.setItem("walikale-web-users", JSON.stringify(users));
}

function getCurrentInvoiceYear() {
  return new Date().getFullYear();
}

function getInvoiceSeriesLabel(seriesIndex: number) {
  let index = seriesIndex;
  let label = "";

  do {
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);

  return label;
}

function getInvoiceSeriesIndex(label: string) {
  return label
    .toUpperCase()
    .split("")
    .reduce((accumulator, character) => accumulator * 26 + (character.charCodeAt(0) - 64), 0) - 1;
}

// Same format as the PCs (Fact-SA26-P1-0001), with W as the web device code.
function buildInvoiceReference(year: number, seriesIndex: number, number: number, deviceCode = WEB_DEVICE_CODE) {
  const yearCode = String(year).slice(-2);
  return `Fact-S${getInvoiceSeriesLabel(seriesIndex)}${yearCode}-${deviceCode}-${String(number).padStart(4, "0")}`;
}

function buildInvoiceSeriesInfo(year: number, seriesIndex: number, nextNumber: number): InvoiceSeriesInfo {
  return {
    seriesLabel: getInvoiceSeriesLabel(seriesIndex),
    year,
    yearCode: String(year).slice(-2),
    nextNumber,
    nextReference: buildInvoiceReference(year, seriesIndex, nextNumber),
    lastReference: nextNumber > 1 ? buildInvoiceReference(year, seriesIndex, nextNumber - 1) : null,
    deviceCode: WEB_DEVICE_CODE,
  };
}

function loadWebInvoiceSeries() {
  const stored = loadJson("walikale-web-invoice-series", webSeedInvoiceSeries);
  const currentYear = getCurrentInvoiceYear();

  if (stored.year !== currentYear) {
    const resetInfo = buildInvoiceSeriesInfo(currentYear, 0, 1);
    localStorage.setItem("walikale-web-invoice-series", JSON.stringify(resetInfo));
    return resetInfo;
  }

  return { ...stored, deviceCode: WEB_DEVICE_CODE };
}

function persistWebInvoiceSeries(info: InvoiceSeriesInfo) {
  localStorage.setItem("walikale-web-invoice-series", JSON.stringify(info));
}

function createIsolatedSupabaseClient() {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Supabase n'est pas configure sur cette application.");
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

async function getCurrentSupabaseInventoryCycle() {
  const client = getSupabaseClient();
  // Current cycle = most recently started (ids no longer follow the cycle order once several devices sync).
  const cycleResult = await client
    .from("inventory_cycles")
    .select("id, label")
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  let cycle = ensureOptionalData(cycleResult.data, cycleResult.error) as SupabaseInventoryCycleRow | null;

  if (!cycle) {
    const insertResult = await client
      .from("inventory_cycles")
      .insert({
        label: "Cycle 1",
      })
      .select("id, label")
      .single();
    cycle = ensureData(insertResult.data, insertResult.error) as SupabaseInventoryCycleRow;
  }

  return cycle as SupabaseInventoryCycleRow & { label?: string };
}

async function getCurrentSupabaseInventoryCycleId() {
  return (await getCurrentSupabaseInventoryCycle()).id;
}

function computeMetrics(products: Product[]): DashboardMetrics {
  const sales = loadJson("walikale-web-sales", webSeedSales);
  const expenses = loadJson("walikale-web-expenses", webSeedExpenses);
  const totalSalesAmount = sales.reduce((sum, item) => sum + item.amount, 0);
  const totalExpenses = expenses.reduce((sum, item) => sum + item.amount, 0);
  return {
    totalStock: products.reduce((sum, item) => sum + item.quantity, 0),
    totalProducts: products.length,
    dailySales: sales.length,
    suppliers: new Set(products.map((item) => item.supplier)).size,
    totalSalesAmount,
    totalExpenses,
    netSalesAmount: totalSalesAmount - totalExpenses,
  };
}

function computeCurrentStock(products: Product[]): StockRow[] {
  return products.map((item) => ({
    productId: item.id,
    productName: item.name,
    quantityIn: item.quantity,
    quantityOut: 0,
    currentStock: item.quantity,
    alertThreshold: item.alertThreshold,
  }));
}

function loadJson<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as T) : fallback;
}

function persistWeb(products: Product[], history: SupplyHistoryItem[], sales?: SaleRecord[], saleDetails?: SaleDetail[]) {
  localStorage.setItem("walikale-web-products", JSON.stringify(products));
  localStorage.setItem("walikale-web-history", JSON.stringify(history));
  if (!localStorage.getItem("walikale-web-clients")) {
    localStorage.setItem("walikale-web-clients", JSON.stringify(webSeedClients));
  }
  if (!localStorage.getItem("walikale-web-users")) {
    localStorage.setItem("walikale-web-users", JSON.stringify(webSeedUsers));
  }
  if (sales) {
    localStorage.setItem("walikale-web-sales", JSON.stringify(sales));
  }
  if (saleDetails) {
    localStorage.setItem("walikale-web-sale-details", JSON.stringify(saleDetails));
  }
}

function persistWebServices(services: Service[]) {
  localStorage.setItem("walikale-web-services", JSON.stringify(services));
}

function persistWebActivityHistory(history: ActivityHistoryItem[]) {
  localStorage.setItem("walikale-web-activity-history", JSON.stringify(history));
}

function persistWebExpenses(expenses: ExpenseItem[]) {
  localStorage.setItem("walikale-web-expenses", JSON.stringify(expenses));
}

function mergeSaleItems(items: SaleItemDraft[]) {
  const grouped = new Map<number, number>();

  items.forEach((item) => {
    grouped.set(item.productId, (grouped.get(item.productId) ?? 0) + item.quantity);
  });

  return Array.from(grouped.entries()).map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
}

function mergeSaleServiceItems(items: SaleServiceItemDraft[]) {
  const grouped = new Map<number, number>();

  items.forEach((item) => {
    grouped.set(item.serviceId, (grouped.get(item.serviceId) ?? 0) + item.quantity);
  });

  return Array.from(grouped.entries()).map(([serviceId, quantity]) => ({
    serviceId,
    quantity,
  }));
}

function isSupabaseEnabled() {
  return !window.desktopApi && Boolean(supabase);
}

function getSupabaseClient() {
  if (!supabase) {
    throw new Error("Supabase n'est pas configure.");
  }

  return supabase;
}

async function ensureDesktopSupabaseSession() {
  if (!window.desktopApi) {
    return getSupabaseClient();
  }

  if (desktopSupabaseAuthBlockedUntil > Date.now()) {
    const waitSeconds = Math.max(1, Math.ceil((desktopSupabaseAuthBlockedUntil - Date.now()) / 1000));
    throw new Error(
      `Connexion cloud temporairement limitee par Supabase. Reessayez dans ${waitSeconds} seconde(s).`
    );
  }

  const credentials = (await window.desktopApi.getCurrentSyncCredentials()) as DesktopSyncCredentials;
  const normalizedEmail = credentials.email.toLowerCase();

  if (desktopSupabaseSessionPromise && desktopSupabaseSessionEmail === normalizedEmail) {
    return desktopSupabaseSessionPromise;
  }

  desktopSupabaseSessionPromise = null;
  desktopSupabaseSessionEmail = normalizedEmail;

  desktopSupabaseSessionPromise = (async () => {
    const client = getSupabaseClient();
    const currentSession = await client.auth.getSession();
    const sessionUser = currentSession.data.session?.user ?? null;

    if (sessionUser?.email?.toLowerCase() === normalizedEmail) {
      return client;
    }

    if (sessionUser) {
      const signOutResult = await client.auth.signOut();
      if (signOutResult.error) {
        throw new Error(signOutResult.error.message || "Impossible de reinitialiser la session Supabase.");
      }
    }

    const signInResult = await client.auth.signInWithPassword({
      email: credentials.email,
      password: credentials.password,
    });

    if (signInResult.error) {
      const message = signInResult.error.message || "authentification refusee.";
      const normalized = message.toLowerCase();

      if (normalized.includes("rate limit")) {
        desktopSupabaseAuthBlockedUntil = Date.now() + desktopSupabaseAuthRetryDelayMs;
        throw new Error(
          `Connexion cloud temporairement limitee par Supabase pour ${credentials.email}. Attendez environ 60 secondes puis relancez la synchronisation.`
        );
      }

      if (normalized.includes("invalid login credentials")) {
        const authClient = createIsolatedSupabaseClient();
        const signUpResult = await authClient.auth.signUp({
          email: credentials.email,
          password: credentials.password,
        });

        if (signUpResult.error) {
          const signUpMessage = signUpResult.error.message || "creation du compte cloud refusee.";
          const signUpNormalized = signUpMessage.toLowerCase();

          if (signUpNormalized.includes("rate limit") || signUpNormalized.includes("too many requests")) {
            desktopSupabaseAuthBlockedUntil = Date.now() + desktopSupabaseAuthRetryDelayMs;
            throw new Error(
              `Creation du compte cloud temporairement limitee par Supabase pour ${credentials.email}. Attendez environ 60 secondes puis relancez la synchronisation.`
            );
          }

          if (!isRecoverableSupabaseSignUpError(signUpMessage)) {
            throw new Error(`Impossible de creer le compte cloud pour ${credentials.email}: ${signUpMessage}`);
          }
        }

        const retrySignInResult = await client.auth.signInWithPassword({
          email: credentials.email,
          password: credentials.password,
        });

        if (retrySignInResult.error) {
          throw new Error(
            `Impossible d'ouvrir la session cloud pour ${credentials.email}: ${retrySignInResult.error.message || "authentification refusee."}`
          );
        }

        desktopSupabaseAuthBlockedUntil = 0;
        return client;
      }

      throw new Error(`Impossible d'ouvrir la session cloud pour ${credentials.email}: ${message}`);
    }

    desktopSupabaseAuthBlockedUntil = 0;
    return client;
  })();

  try {
    return await desktopSupabaseSessionPromise;
  } catch (error) {
    desktopSupabaseSessionPromise = null;
    desktopSupabaseSessionEmail = null;
    throw error;
  }
}

function getWebSourceDeviceLabel() {
  if (typeof navigator === "undefined") {
    return "Navigateur web";
  }

  const platform = navigator.platform?.trim() || "web";
  return `Navigateur ${platform}`;
}

async function insertSupabaseAuditLog(
  client: ReturnType<typeof getSupabaseClient>,
  entry: {
    action: string;
    target_table: string;
    target_id?: number | null;
    details?: string | null;
  }
) {
  let actor: AppUser | null = null;

  try {
    actor = await getSupabaseSessionProfile();
  } catch {
    actor = null;
  }

  const result = await client.from("audit_logs").insert({
    user_id: actor?.id ?? null,
    action: entry.action,
    target_table: entry.target_table,
    target_id: entry.target_id ?? null,
    details: entry.details ?? null,
    actor_name: actor?.fullName ?? null,
    actor_username: actor?.username ?? null,
    source_device: getWebSourceDeviceLabel(),
    source_platform: "web",
  });

  ensureData(result.data ?? [], result.error);
}

function formatAuditActorLabel(row: SupabaseAuditLogRow) {
  const actorName = relationFirst(row.user)?.full_name ?? row.actor_name ?? "Utilisateur non precise";
  const actorUsername = row.actor_username ? ` [${row.actor_username}]` : "";
  const platform = displayAuditPlatform(row.source_platform);
  const sourcePlatform = platform ? ` - ${platform}` : "";
  const sourceDevice = row.source_device ? ` - ${row.source_device}` : "";
  return `${actorName}${actorUsername}${sourcePlatform}${sourceDevice}`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCurrency(value: number) {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `${safeValue % 1 === 0 ? safeValue.toFixed(0) : safeValue.toFixed(2)} FC`;
}

function getBrowserBrandLogoSrc() {
  if (typeof document === "undefined") {
    return "";
  }

  const logo = document.querySelector<HTMLImageElement>(".brand-logo");
  return logo?.src ?? "";
}

function buildBrowserSaleDocumentHtml(sale: SaleDetail, format: "invoice" | "receipt", marks: DocumentMarks, info: CompanyInfo) {
  // A4 invoice in dollars when chosen for this sale; the ticket stays in francs.
  const money = invoiceMoney(format === "invoice" ? sale : {});
  const amount = (value: number) => money.format(value, formatCurrency);
  const logoSrc = getBrowserBrandLogoSrc();
  const creditLinesHtml = creditDocumentLines(sale)
    .map(
      (line) =>
        `<div class="credit-line${line.strong ? " credit-due" : ""}"><span>${escapeHtml(line.label)}</span><strong>${
          line.amount !== undefined ? amount(line.amount) : escapeHtml(line.text ?? "")
        }</strong></div>`
    )
    .join("");
  const rows = sale.items
    .map((item) => {
      const label = item.lineType === "service" ? `${item.productName} (Service)` : saleLineDisplay(item).name;
      const category = item.category ? `<div class="line-category">${escapeHtml(item.category)}</div>` : "";
      return `
        <tr>
          <td>
            <div class="line-name">${escapeHtml(label)}</div>
            ${category}
          </td>
          <td>${escapeHtml(saleLineDisplay(item).quantity)}</td>
          <td>${amount(saleLineDisplay(item).unitPrice)}</td>
          <td>${amount(item.lineTotal)}</td>
        </tr>
      `;
    })
    .join("");

  const compactRows = sale.items
    .map((item) => {
      const label = item.lineType === "service" ? `${item.productName} (Service)` : saleLineDisplay(item).name;
      return `
        <div class="receipt-line">
          <div class="line-name">${escapeHtml(label)}</div>
          <div class="receipt-meta-line">
            <span>${escapeHtml(saleLineDisplay(item).quantity)} x ${formatCurrency(saleLineDisplay(item).unitPrice)}</span>
            <strong>${formatCurrency(item.lineTotal)}</strong>
          </div>
        </div>
      `;
    })
    .join("");

  const body =
    format === "receipt"
      ? `
        <div class="receipt-sheet">
          <div class="receipt-head">
            ${logoSrc ? `<img class="receipt-logo" src="${logoSrc}" alt="${COMPANY_NAME}" />` : ""}
            <h1>${COMPANY_NAME}</h1>
            <p>Gestion des stocks</p>
            ${companyInfoHtml(info, { style: "plain", fields: ["rccm", "idNat"] })}
          </div>
          <div class="receipt-block">
            <div><span>${sale.cancellation ? "TICKET ANNULÉ" : "Ticket"}</span><strong>${escapeHtml(sale.reference)}</strong></div>
            <div><span>Date</span><strong>${escapeHtml(sale.date)}</strong></div>
            <div><span>Client</span><strong>${escapeHtml(sale.clientName)}</strong></div>
            <div><span>Paiement</span><strong>${escapeHtml(paymentMethodLabel(sale.paymentMethod))}</strong></div>
          </div>
          <div class="receipt-lines">${compactRows}</div>
          <div class="receipt-total">
            <span>Total</span>
            <strong>${formatCurrency(sale.amount)}</strong>
          </div>
          ${creditLinesHtml}
        </div>
      `
      : `
        <div class="invoice-sheet">
          <div class="invoice-head">
            <div class="invoice-brand">
              ${logoSrc ? `<img class="invoice-logo" src="${logoSrc}" alt="${COMPANY_NAME}" />` : ""}
              <div class="invoice-brand-copy">
                <p class="invoice-kicker">Facture client</p>
                <h1>${COMPANY_NAME}</h1>
                <p>Gestion des stocks et ventes</p>
                ${companyLegalLine(info) ? `<p>${companyLegalLine(info)}</p>` : ""}
              </div>
            </div>
            <div class="invoice-title">
              <h2>${sale.cancellation ? "FACTURE ANNULÉE" : "FACTURE"}</h2>
              <p>Reference : ${escapeHtml(sale.reference)}</p>
              <p>Date : ${escapeHtml(sale.date)}</p>
            </div>
          </div>
          <div class="invoice-meta">
            <div><span>Client</span><strong>${escapeHtml(sale.clientName)}</strong></div>
            <div><span>Paiement</span><strong>${escapeHtml(paymentMethodLabel(sale.paymentMethod))}</strong></div>
            ${info.phone ? `<div><span>Contact</span><strong>${escapeHtml(info.phone)}</strong></div>` : ""}
            <div><span>Adresse</span><strong>Q. Camp TP, avenue Kuya, vers Mubi</strong></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Designation</th>
                <th>Quantite</th>
                <th>Prix unitaire</th>
                <th>Sous-total</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="invoice-total">
            <span>Total a payer</span>
            <strong>${amount(sale.amount)}</strong>
          </div>
          ${creditLinesHtml}
          ${money.rate ? `<p class="rate-note">Montants en dollars americains - ${rateText(money.rate)}</p>` : ""}
          <div class="invoice-signature">
            ${documentMarksHtml(marks)}
            <p>Pour ${COMPANY_NAME}</p>
          </div>
          <div class="invoice-footer">
            ${companyLegalLine(info) ? `<p>${companyLegalLine(info)}</p>` : ""}
            <p>E-mail : walikaletoworld.rt@gmail.com</p>
          </div>
        </div>
      `;

  return `
    <!DOCTYPE html>
    <html lang="fr">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>${escapeHtml(sale.reference)}</title>
        <style>
          * { box-sizing: border-box; }
          body {
            margin: 0;
            font-family: "Segoe UI", Arial, sans-serif;
            color: #10213c;
            background: #f3f7fc;
            padding: 24px;
          }
          .invoice-sheet, .receipt-sheet {
            background: #fff;
            margin: 0 auto;
            box-shadow: 0 18px 48px rgba(15, 35, 65, 0.12);
          }
          .invoice-sheet {
            max-width: 820px;
            border-radius: 18px;
            padding: 26px 26px 22px;
          }
          .invoice-head {
            display: flex;
            justify-content: space-between;
            gap: 18px;
            align-items: flex-start;
            border-bottom: 1px solid #d6e4f5;
            padding-bottom: 18px;
          }
          .invoice-brand {
            display: flex;
            align-items: flex-start;
            gap: 14px;
          }
          .invoice-brand-copy {
            display: grid;
            gap: 4px;
          }
          .invoice-logo {
            width: 84px;
            height: auto;
            object-fit: contain;
          }
          h1, h2, p { margin: 0; }
          .invoice-kicker {
            color: #1567d8;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          .invoice-brand p, .invoice-title p, .invoice-footer p {
            color: #5f7391;
            margin-top: 4px;
          }
          .invoice-brand h1 {
            font-size: 26px;
            line-height: 1.1;
          }
          .invoice-title { text-align: right; }
          .invoice-title h2 {
            color: #1567d8;
            margin-bottom: 8px;
            font-size: 24px;
            letter-spacing: 0.04em;
          }
          .invoice-meta {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 10px;
            margin: 18px 0 16px;
          }
          .invoice-meta div, .receipt-block div {
            border: 1px solid #dbe6ef;
            border-radius: 12px;
            padding: 10px 12px;
            background: #fafcff;
          }
          .invoice-meta span, .receipt-block span {
            display: block;
            color: #5f7391;
            font-size: 11px;
            margin-bottom: 4px;
            text-transform: uppercase;
            letter-spacing: 0.04em;
          }
          table {
            width: 100%;
            border-collapse: collapse;
          }
          thead th {
            text-align: left;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: #5f7391;
            background: #f4f8fd;
            padding: 10px 12px;
          }
          tbody td {
            padding: 11px 12px;
            border-bottom: 1px solid #e5edf6;
            vertical-align: top;
            font-size: 14px;
          }
          .line-name { font-weight: 600; }
          .line-category {
            color: #7084a0;
            font-size: 12px;
            margin-top: 4px;
          }
          .credit-line {
            display: flex;
            justify-content: space-between;
            padding: 6px 16px;
            font-size: 14px;
          }
          .credit-line.credit-due {
            color: #b42318;
            font-size: 16px;
            font-weight: 700;
          }
          .invoice-total, .receipt-total {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-top: 18px;
            padding: 14px 16px;
            border-radius: 14px;
            background: #eef5ff;
            font-size: 17px;
            font-weight: 700;
          }
          .rate-note { margin: 8px 0 0; text-align: right; color: #4e647f; font-size: 12px; }
          .invoice-signature { width: 72mm; margin: 14px 0 0 auto; text-align: center; break-inside: avoid; }
          .invoice-signature p { margin: 0; padding-top: 5px; border-top: 1px solid #8aa4c4; color: #4e647f; font-size: 12px; }
          ${DOCUMENT_MARKS_CSS}
          .invoice-footer {
            margin-top: 16px;
            padding-top: 12px;
            border-top: 1px solid #e5edf6;
            text-align: center;
          }
          .invoice-footer p {
            font-size: 11px;
            line-height: 1.45;
          }
          .receipt-sheet {
            width: 80mm;
            border-radius: 0;
            padding: 12px;
            box-shadow: none;
          }
          .receipt-head { text-align: center; }
          .receipt-logo {
            width: 68px;
            height: auto;
            object-fit: contain;
            margin-bottom: 6px;
          }
          .receipt-head p {
            color: #5f7391;
            margin-top: 4px;
            font-size: 12px;
          }
          .receipt-block, .receipt-lines {
            display: grid;
            gap: 8px;
            margin-top: 12px;
          }
          .receipt-line {
            border-bottom: 1px dashed #d4ddea;
            padding-bottom: 8px;
          }
          .receipt-meta-line {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            margin-top: 4px;
            font-size: 12px;
            color: #516785;
          }
          @media print {
            body {
              background: #fff;
              padding: 0;
            }
            .invoice-sheet, .receipt-sheet {
              box-shadow: none;
              margin: 0;
            }
            .invoice-sheet {
              max-width: none;
              border-radius: 0;
              padding: 0;
            }
          }
          @media (max-width: 760px) {
            body {
              padding: 12px;
            }
            .invoice-sheet {
              padding: 18px;
            }
            .invoice-head,
            .invoice-meta {
              grid-template-columns: 1fr;
              display: grid;
            }
            .invoice-title {
              text-align: left;
            }
          }
        </style>
      </head>
      <body>
        ${body}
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

function printBrowserSaleDocument(
  sale: SaleDetail,
  format: "invoice" | "receipt",
  marks: DocumentMarks = NO_DOCUMENT_MARKS,
  info: CompanyInfo = DEFAULT_COMPANY_INFO
) {
  if (typeof window === "undefined") {
    return false;
  }

  const popup = window.open("", "_blank", format === "receipt" ? "width=420,height=900" : "width=1100,height=900");
  if (!popup) {
    throw new Error("Impossible d'ouvrir la fenetre d'impression. Autorisez les popups puis reessayez.");
  }

  popup.document.open();
  popup.document.write(buildBrowserSaleDocumentHtml(sale, format, marks, info));
  popup.document.close();
  return true;
}

function ensureData<T>(data: T | null, error: { message?: string } | null | undefined) {
  if (error) {
    throw new Error(error.message || "Erreur Supabase.");
  }

  if (data === null) {
    throw new Error("Aucune donnee recue depuis Supabase.");
  }

  return data;
}

function ensureOptionalData<T>(data: T | null, error: { message?: string } | null | undefined) {
  if (error) {
    throw new Error(error.message || "Erreur Supabase.");
  }

  return data;
}

function mapSupabaseProduct(row: SupabaseProductRow, currentStock = 0): Product {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category,
    purchasePrice: Number(row.purchase_price),
    sellingPrice: Number(row.selling_price),
    quantity: currentStock,
    unit: row.unit,
    alertThreshold: row.alert_threshold,
    supplier: row.supplier,
    updatedAt: row.updated_at,
    packLabel: row.pack_label ?? null,
    packSize: row.pack_size === null || row.pack_size === undefined ? null : Number(row.pack_size),
    packPrice: row.pack_price === null || row.pack_price === undefined ? null : Number(row.pack_price),
  };
}

function mapSupabaseClient(row: SupabaseClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ?? "",
    address: row.address ?? "",
    email: row.email ?? "",
    createdAt: row.created_at,
  };
}

function formatFrenchDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("fr-FR");
}

function parseMikhmonCsv(content: string) {
  const parseLine = (line: string) => {
    const values: string[] = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === '"') {
        if (quoted && line[index + 1] === '"') { value += '"'; index += 1; } else quoted = !quoted;
      } else if (character === "," && !quoted) { values.push(value); value = ""; } else value += character;
    }
    values.push(value);
    return values;
  };
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /\bdate\b/i.test(line) && /\bprice\b/i.test(line));
  if (headerIndex < 0) throw new Error("Le fichier Mikhmon doit contenir les colonnes Date et Price.");
  const headers = parseLine(lines[headerIndex]).map((value) => value.trim().toLowerCase());
  const indexOf = (name: string) => headers.findIndex((value) => value === name);
  const dateIndex = indexOf("date"), timeIndex = indexOf("time"), usernameIndex = indexOf("username"), priceIndex = indexOf("price");
  if ([dateIndex, timeIndex, usernameIndex, priceIndex].some((index) => index < 0)) throw new Error("Colonnes Mikhmon attendues : Date, Time, Username et Price.");
  const profileIndex = indexOf("profile"), commentIndex = indexOf("comment");
  const errors: string[] = [];
  const rows = lines.slice(headerIndex + 1).flatMap((line, offset) => {
    const row = parseLine(line);
    const date = row[dateIndex]?.trim() ?? "", time = row[timeIndex]?.trim() ?? "", username = row[usernameIndex]?.trim() ?? "";
    const amount = Number((row[priceIndex] ?? "").replace(/[^0-9.-]/g, ""));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}:\d{2}$/.test(time) || !username || !Number.isFinite(amount) || amount <= 0) {
      errors.push(`Ligne ${headerIndex + offset + 2} ignoree : donnees Mikhmon invalides.`); return [];
    }
    const profile = profileIndex >= 0 ? row[profileIndex]?.trim() ?? "" : "";
    const comment = commentIndex >= 0 ? row[commentIndex]?.trim() ?? "" : "";
    return [{ sold_at: `${date}T${time}.000Z`, username, profile, comment, amount, source_key: `${date}|${time}|${username}|${profile}|${comment}|${amount}` }];
  });
  return { rows, errors };
}

function formatFrenchDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function relationFirst<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

async function deleteSupabaseRows(table: string) {
  const client = await ensureDesktopSupabaseSession();
  const result = await client.from(table).delete().gte("id", 0);
  ensureData(result.data ?? [], result.error);
}

async function getCloudLastChangeAt() {
  const client = await ensureDesktopSupabaseSession();
  const result = await client
    .from("audit_logs")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = ensureOptionalData(result.data, result.error) as { created_at: string } | null;
  return row?.created_at ?? null;
}

function extractMissingSupabaseRelation(message: string) {
  const schemaCacheMatch = message.match(/table 'public\.([^']+)'/i);
  if (schemaCacheMatch?.[1]) {
    return schemaCacheMatch[1];
  }

  const relationMatch = message.match(/relation ["']?public\.([^"'\s]+)["']?/i);
  if (relationMatch?.[1]) {
    return relationMatch[1];
  }

  return null;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  if (error && typeof error === "object") {
    const candidate = error as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      code?: unknown;
      error_description?: unknown;
    };

    const parts = [
      typeof candidate.message === "string" ? candidate.message : null,
      typeof candidate.details === "string" ? candidate.details : null,
      typeof candidate.hint === "string" ? candidate.hint : null,
      typeof candidate.error_description === "string" ? candidate.error_description : null,
      typeof candidate.code === "string" ? `code: ${candidate.code}` : null,
    ].filter((part): part is string => Boolean(part && part.trim().length > 0));

    if (parts.length > 0) {
      return parts.join(" | ");
    }

    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }

  return String(error);
}

function normalizeSupabaseSyncError(error: unknown) {
  const message = getErrorMessage(error);
  const missingRelation = extractMissingSupabaseRelation(message);

  if (missingRelation) {
    return new Error(
      `Le schema Supabase est incomplet. La table ou vue '${missingRelation}' est absente. Executez la migration correspondante dans database (notamment supabase-cybercafe-migration.sql pour le module Cybercafe), puis relancez la synchronisation.`
    );
  }

  return new Error(message);
}

async function assertSupabaseSyncSchema() {
  const client = getSupabaseClient();
  const checks: Array<{ relation: string; column: string }> = [
    { relation: "users", column: "id" },
    { relation: "products", column: "id" },
    { relation: "services", column: "id" },
    { relation: "cybercafe_tariffs", column: "id" },
    { relation: "clients", column: "id" },
    { relation: "expenses", column: "id" },
    { relation: "initial_stocks", column: "id" },
    { relation: "replenishments", column: "id" },
    { relation: "sales", column: "id" },
    { relation: "sale_items", column: "id" },
    { relation: "sale_service_items", column: "id" },
    { relation: "cybercafe_sales", column: "id" },
    { relation: "mikhmon_sales", column: "id" },
    { relation: "stock_movements", column: "id" },
    { relation: "audit_logs", column: "id" },
    { relation: "invoice_sequences", column: "id" },
    { relation: "inventory_cycles", column: "id" },
    { relation: "current_stock_view", column: "product_id" },
  ];

  for (const check of checks) {
    const result = await client.from(check.relation).select(check.column).limit(1);

    if (result.error) {
      throw normalizeSupabaseSyncError(result.error);
    }
  }
}

const syncBucketDefinitions: Record<string, { label: string; tables: string[] }> = {
  products: { label: "Produits", tables: ["products"] },
  services: { label: "Services", tables: ["services"] },
  cybercafe: { label: "Cybercafe", tables: ["cybercafe_tariffs", "cybercafe_sales", "mikhmon_sales"] },
  clients: { label: "Clients", tables: ["clients", "client_document_profiles"] },
  expenses: { label: "Depenses", tables: ["expenses"] },
  initial_stocks: { label: "Stock initial", tables: ["initial_stocks"] },
  replenishments: { label: "Reapprovisionnements", tables: ["replenishments"] },
  sales: { label: "Ventes et mouvements", tables: ["sales", "sale_items", "sale_service_items", "sale_cancellations", "stock_movements"] },
  debts: { label: "Dettes", tables: ["debt_payments"] },
  purchase_orders: { label: "Commandes", tables: ["purchase_orders", "purchase_order_items", "purchase_order_files"] },
  document_marks: { label: "Signature et cachet", tables: ["document_marks"] },
  proformas: { label: "Proformas", tables: ["proformas", "proforma_items"] },
  users: { label: "Utilisateurs", tables: ["users"] },
  invoice_sequences: { label: "Facturation", tables: ["invoice_sequences"] },
  inventory_cycles: { label: "Inventaire", tables: ["inventory_cycles"] },
};

const syncTableToBucketKey = new Map(
  Object.entries(syncBucketDefinitions).flatMap(([bucketKey, definition]) =>
    definition.tables.map((table) => [table, bucketKey] as const)
  )
);

function getSyncBucketLabel(key: string) {
  return syncBucketDefinitions[key]?.label ?? key.split("_").join(" ");
}

function normalizeSyncBucketKey(key: string) {
  return syncTableToBucketKey.get(key) ?? key;
}

function groupSyncBuckets(
  buckets: Array<{ key: string; label: string; count: number }>
): SyncConflictBucket[] {
  const grouped = new Map<string, SyncConflictBucket>();

  buckets.forEach((bucket) => {
    const normalizedKey = normalizeSyncBucketKey(bucket.key);
    const existing = grouped.get(normalizedKey);
    if (existing) {
      existing.count += bucket.count;
      return;
    }

    grouped.set(normalizedKey, {
      key: normalizedKey,
      label: getSyncBucketLabel(normalizedKey),
      count: bucket.count,
    });
  });

  return [...grouped.values()].sort(
    (left, right) => right.count - left.count || left.label.localeCompare(right.label, "fr", { sensitivity: "base" })
  );
}

// Logins and logouts stay in the history but change no data, so they never count as sync changes.
// Keep in sync with SESSION_AUDIT_DETAIL_PREFIXES in electron/database.ts.
const SESSION_AUDIT_DETAIL_PREFIXES = [
  "Connexion utilisateur",
  "Deconnexion utilisateur",
  "Connexion cloud synchronisee localement",
  "Compte cloud memorise localement",
];

function isSessionAuditLog(row: { target_table?: string | null; details?: string | null }) {
  const details = row.details ?? "";
  return row.target_table === "users" && SESSION_AUDIT_DETAIL_PREFIXES.some((prefix) => details.startsWith(prefix));
}

function buildSyncBucketsFromAuditLogs(
  rows: Array<{ target_table?: string | null; details?: string | null; created_at?: string | null }>,
  since: string | null
) {
  const counts = new Map<string, number>();
  let latestChangedAt: string | null = null;
  const sinceTime = since ? new Date(since).getTime() : null;

  rows.forEach((row) => {
    if (isSessionAuditLog(row)) {
      return;
    }

    const createdAt = row.created_at ?? null;
    const createdTime = createdAt ? new Date(createdAt).getTime() : null;

    if (sinceTime !== null && createdTime !== null && createdTime <= sinceTime) {
      return;
    }

    const key = normalizeSyncBucketKey(row.target_table ?? "autre");
    counts.set(key, (counts.get(key) ?? 0) + 1);

    if (createdAt && (!latestChangedAt || new Date(createdAt).getTime() > new Date(latestChangedAt).getTime())) {
      latestChangedAt = createdAt;
    }
  });

  const buckets = [...counts.entries()]
    .map(([key, count]) => ({
      key,
      label: getSyncBucketLabel(key),
      count,
    }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "fr", { sensitivity: "base" }));

  return {
    buckets,
    latestChangedAt,
  };
}

async function getCloudSnapshot(): Promise<SyncSnapshot> {
  const client = getSupabaseClient();
  const [
    users,
    products,
    services,
    cybercafeTariffs,
    clients,
    expenses,
    initialStocks,
    replenishments,
    sales,
    saleItems,
    saleServiceItems,
    cybercafeSales,
    mikhmonSales,
    stockMovements,
    auditLogs,
    invoiceSequences,
    inventoryCycles,
  ] = await Promise.all([
    client.from("users").select("id, auth_user_id, full_name, username, email, password_hash, role, active, created_at, last_login_at").order("id", { ascending: true }),
    client.from("products").select("id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier, created_at, updated_at").order("id", { ascending: true }),
    client.from("services").select("id, name, category, unit_price, description, active, created_at, updated_at").order("id", { ascending: true }),
    client.from("cybercafe_tariffs").select("id, name, unit_price, active, created_at, updated_at").order("id", { ascending: true }),
    client.from("clients").select("id, name, phone, address, email, created_at").order("id", { ascending: true }),
    client.from("expenses").select("id, detail, nature, amount, expense_date, user_id, approved_by, purpose").order("id", { ascending: true }),
    client.from("initial_stocks").select("id, product_id, quantity, purchase_price, stock_date, cycle_id, user_id, note").order("id", { ascending: true }),
    client.from("replenishments").select("id, product_id, quantity, purchase_price, supplier, lot_number, transport_total, replenished_at, cycle_id, user_id, note").order("id", { ascending: true }),
    client.from("sales").select("id, reference, client_id, sold_at, total_amount, payment_method, cycle_id, user_id").order("id", { ascending: true }),
    client.from("sale_items").select("id, sale_id, product_id, quantity, unit_price, line_total").order("id", { ascending: true }),
    client.from("sale_service_items").select("id, sale_id, service_id, quantity, unit_price, line_total").order("id", { ascending: true }),
    client.from("cybercafe_sales").select("id, tariff_id, quantity, unit_price, total_amount, sold_at, payment_method, note, user_id").order("id", { ascending: true }),
    client.from("mikhmon_sales").select("id, sold_at, username, profile, comment, amount, source_key, source_file, imported_at, user_id").order("id", { ascending: true }),
    client.from("stock_movements").select("id, product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id").order("id", { ascending: true }),
    client.from("audit_logs").select("id, user_id, action, target_table, target_id, details, actor_name, actor_username, source_device, source_platform, created_at").order("id", { ascending: true }),
    client.from("invoice_sequences").select("id, current_year, series_index, next_number, updated_at").order("id", { ascending: true }),
    client.from("inventory_cycles").select("id, label, started_at, user_id").order("id", { ascending: true }),
  ]);

  return {
    users: ensureData(users.data, users.error) as Array<Record<string, unknown>>,
    products: ensureData(products.data, products.error) as Array<Record<string, unknown>>,
    services: ensureData(services.data, services.error) as Array<Record<string, unknown>>,
    cybercafeTariffs: ensureData(cybercafeTariffs.data, cybercafeTariffs.error) as Array<Record<string, unknown>>,
    clients: ensureData(clients.data, clients.error) as Array<Record<string, unknown>>,
    expenses: ensureData(expenses.data, expenses.error) as Array<Record<string, unknown>>,
    initialStocks: ensureData(initialStocks.data, initialStocks.error) as Array<Record<string, unknown>>,
    replenishments: ensureData(replenishments.data, replenishments.error) as Array<Record<string, unknown>>,
    sales: ensureData(sales.data, sales.error) as Array<Record<string, unknown>>,
    saleItems: ensureData(saleItems.data, saleItems.error) as Array<Record<string, unknown>>,
    saleServiceItems: ensureData(saleServiceItems.data, saleServiceItems.error) as Array<Record<string, unknown>>,
    cybercafeSales: ensureData(cybercafeSales.data, cybercafeSales.error) as Array<Record<string, unknown>>,
    mikhmonSales: ensureData(mikhmonSales.data, mikhmonSales.error) as Array<Record<string, unknown>>,
    stockMovements: ensureData(stockMovements.data, stockMovements.error) as Array<Record<string, unknown>>,
    auditLogs: ensureData(auditLogs.data, auditLogs.error) as Array<Record<string, unknown>>,
    invoiceSequences: ensureData(invoiceSequences.data, invoiceSequences.error) as Array<Record<string, unknown>>,
    inventoryCycles: ensureData(inventoryCycles.data, inventoryCycles.error) as Array<Record<string, unknown>>,
  };
}

async function getSyncConflictPreviewFromSupabaseAndDesktop(
  localStatus: SyncStatus,
  cloudLastChangeAt: string | null
): Promise<SyncConflictPreview> {
  if (!window.desktopApi) {
    throw new Error("Apercu de conflit reserve a l'application desktop.");
  }

  const [localOverview, cloudAuditLogsResult] = await Promise.all([
    window.desktopApi.getPendingSyncOverview(),
    getSupabaseClient()
      .from("audit_logs")
      .select("target_table, details, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
  ]);

  const cloudAuditLogs = ensureData(cloudAuditLogsResult.data, cloudAuditLogsResult.error) as Array<{
    target_table?: string | null;
    details?: string | null;
    created_at?: string | null;
  }>;

  const cloudSummary = buildSyncBucketsFromAuditLogs(cloudAuditLogs, localStatus.lastSyncedAt);
  const groupedLocalBuckets = groupSyncBuckets(localOverview.buckets);

  return {
    localPendingChanges: localStatus.pendingChanges,
    localLastChangeAt: localOverview.latestChangedAt,
    cloudLastChangeAt: cloudSummary.latestChangedAt ?? cloudLastChangeAt,
    localBuckets: groupedLocalBuckets,
    cloudBuckets: cloudSummary.buckets,
  };
}

async function syncUsersToSupabase(snapshotUsers: Array<Record<string, unknown>>) {
  const client = await ensureDesktopSupabaseSession();
  const authClient = createIsolatedSupabaseClient();
  const existingResult = await client
    .from("users")
    .select("id, auth_user_id, full_name, username, email, password_hash, role, active, created_at, last_login_at");
  const existingUsers = ensureData(existingResult.data, existingResult.error) as Array<{
    id: number;
    auth_user_id: string | null;
    full_name: string;
    username: string;
    email: string | null;
    password_hash: string | null;
    role: string;
    active: boolean;
    created_at: string;
      last_login_at: string | null;
  }>;

  const existingByAuthUserId = new Map(
    existingUsers.filter((user) => user.auth_user_id).map((user) => [String(user.auth_user_id), user])
  );
  const existingByUsername = new Map(existingUsers.map((user) => [user.username.toLowerCase(), user]));
  const existingByEmail = new Map(
    existingUsers.filter((user) => user.email).map((user) => [String(user.email).toLowerCase(), user])
  );

  const payload = snapshotUsers.map((rawUser) => {
    const snapshotAuthUserId =
      typeof rawUser.auth_user_id === "string" && rawUser.auth_user_id.trim().length > 0
        ? rawUser.auth_user_id.trim()
        : null;
    const username = String(rawUser.username ?? "").trim().toLowerCase();
    const email = rawUser.email ? String(rawUser.email).trim().toLowerCase() : null;
    const existingUser =
      (snapshotAuthUserId ? existingByAuthUserId.get(snapshotAuthUserId) : undefined) ??
      (email ? existingByEmail.get(email) : undefined) ??
      existingByUsername.get(username);
    const resolvedAuthUserId = existingUser?.auth_user_id ?? null;

    return {
      id: existingUser?.id ?? null,
      auth_user_id: resolvedAuthUserId ?? null,
      full_name: String(rawUser.full_name ?? ""),
      username,
      email,
      password_hash: String(rawUser.password_hash ?? existingUser?.password_hash ?? "") || null,
      role: String(rawUser.role ?? "Employe"),
      active: Boolean(rawUser.active),
      created_at: String(rawUser.created_at ?? new Date().toISOString()),
      last_login_at: rawUser.last_login_at ? String(rawUser.last_login_at) : existingUser?.last_login_at ?? null,
    };
  });

  if (payload.length === 0) {
    return;
  }

  const seenAuthUserIds = new Map<string, string>();
  for (const row of payload) {
    if (!row.auth_user_id) {
      continue;
    }

    const previousUsername = seenAuthUserIds.get(row.auth_user_id);
    if (previousUsername && previousUsername !== row.username) {
      throw new Error(
        `Deux profils locaux (${previousUsername} et ${row.username}) pointent vers le meme compte web (${row.auth_user_id}). Corrigez la duplication des utilisateurs avant de relancer la synchronisation.`
      );
    }

    seenAuthUserIds.set(row.auth_user_id, row.username);
  }

  for (let index = 0; index < payload.length; index += 1) {
    const currentPayload = payload[index];
    const existingUser =
      (currentPayload.auth_user_id ? existingByAuthUserId.get(currentPayload.auth_user_id) : undefined) ??
      (currentPayload.email ? existingByEmail.get(currentPayload.email) : undefined) ??
      existingByUsername.get(currentPayload.username);

    if (currentPayload.auth_user_id || !currentPayload.email) {
      continue;
    }

    const rawUser = snapshotUsers[index];
    const candidatePassword =
      typeof rawUser.auth_sync_password === "string" ? rawUser.auth_sync_password.trim() : "";

    if (!candidatePassword) {
      throw new Error(
        `Le compte web de ${currentPayload.email} ne peut pas etre cree automatiquement car son mot de passe initial n'est plus disponible. Reinitialisez d'abord son mot de passe localement, puis relancez la synchronisation.`
      );
    }

    const signUpResult = await authClient.auth.signUp({
      email: currentPayload.email,
      password: candidatePassword,
      options: {
        data: {
          full_name: currentPayload.full_name,
          username: currentPayload.username,
          role: currentPayload.role,
        },
      },
    });

    if (signUpResult.error) {
      const message = signUpResult.error.message;
      const normalized = message.toLowerCase();

      if (normalized.includes("rate limit") || normalized.includes("too many requests")) {
        throw new Error(
          `Le compte web ${currentPayload.email} n'a pas pu etre cree automatiquement car la limite d'envoi de Supabase a ete atteinte. Creez d'abord cet utilisateur dans Authentication > Users, puis relancez la synchronisation.`
        );
      }

      if (!isRecoverableSupabaseSignUpError(message)) {
        throw new Error(`Impossible de creer le compte web pour ${currentPayload.email}: ${message}`);
      }
    }

    currentPayload.auth_user_id = signUpResult.data.user?.id ?? existingUser?.auth_user_id ?? null;
  }

  const existingPayload = payload.filter((row) => row.id !== null);
  const newPayload = payload
    .filter((row) => row.id === null)
    .map(({ id: _id, ...row }) => row);

  if (existingPayload.length > 0) {
    const upsertResult = await client.from("users").upsert(existingPayload, {
      onConflict: "id",
      ignoreDuplicates: false,
    });
    ensureData(upsertResult.data ?? [], upsertResult.error);
  }

  if (newPayload.length > 0) {
    const insertResult = await client.from("users").insert(newPayload);
    ensureData(insertResult.data ?? [], insertResult.error);
  }
}

function mapSupabaseUser(row: SupabaseUserRow): AppUser {
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    email: row.email ?? "",
    role: row.role,
    active: row.active,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at ?? row.created_at,
  };
}

function normalizeUserDraftForProvisioning(draft: UserDraft) {
  const fullName = draft.fullName.trim();
  const normalizedEmail = draft.email.trim().toLowerCase();
  const normalizedUsername = draft.username.trim().toLowerCase();
  const password = draft.password.trim();

  if (!fullName || !normalizedEmail || !normalizedUsername || !password) {
    throw new Error("Tous les champs utilisateur sont obligatoires.");
  }

  if (password.length < 6) {
    throw new Error("Le mot de passe doit contenir au moins 6 caracteres.");
  }

  return {
    fullName,
    normalizedEmail,
    normalizedUsername,
    password,
  };
}

async function findSupabaseUserProfileByIdentity(
  client: ReturnType<typeof getSupabaseClient>,
  email: string,
  username: string
): Promise<SupabaseUserRow | null> {
  const byEmailResult = await client
    .from("users")
    .select("id, auth_user_id, full_name, username, email, role, active, created_at, last_login_at")
    .eq("email", email)
    .limit(1);
  const byEmailRows = ensureData(byEmailResult.data ?? [], byEmailResult.error) as SupabaseUserRow[];

  if (byEmailRows[0]) {
    return byEmailRows[0];
  }

  const byUsernameResult = await client
    .from("users")
    .select("id, auth_user_id, full_name, username, email, role, active, created_at, last_login_at")
    .eq("username", username)
    .limit(1);
  const byUsernameRows = ensureData(byUsernameResult.data ?? [], byUsernameResult.error) as SupabaseUserRow[];
  return byUsernameRows[0] ?? null;
}

async function provisionUserIntoSupabase(draft: UserDraft, options?: { localUserId?: number }) {
  const client = window.desktopApi ? await ensureDesktopSupabaseSession() : getSupabaseClient();
  const authClient = createIsolatedSupabaseClient();
  const { fullName, normalizedEmail, normalizedUsername, password } = normalizeUserDraftForProvisioning(draft);
  let existingProfile = await findSupabaseUserProfileByIdentity(client, normalizedEmail, normalizedUsername);
  let authUserId = existingProfile?.auth_user_id ?? null;

  if (!authUserId) {
    const signUpResult = await authClient.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name: fullName,
          username: normalizedUsername,
          role: draft.role,
        },
      },
    });

    if (signUpResult.error) {
      const message = signUpResult.error.message || "Impossible de creer le compte Supabase.";
      const normalized = message.toLowerCase();

      if (normalized.includes("rate limit") || normalized.includes("too many requests")) {
        throw new Error(
          `Supabase limite temporairement la creation du compte web pour ${normalizedEmail}. Reessayez un peu plus tard ou lancez la synchronisation ensuite.`
        );
      }

      if (!isRecoverableSupabaseSignUpError(message)) {
        throw new Error(message);
      }
    }

    authUserId = signUpResult.data.user?.id ?? null;

    if (!authUserId) {
      existingProfile = await findSupabaseUserProfileByIdentity(client, normalizedEmail, normalizedUsername);
      authUserId = existingProfile?.auth_user_id ?? null;
    }
  }

  if (!authUserId) {
    throw new Error(
      `Le compte Auth de ${normalizedEmail} semble deja exister, mais son profil applicatif n'a pas pu etre relie automatiquement.`
    );
  }

  const profilePayload = {
    id: existingProfile?.id ?? options?.localUserId,
    auth_user_id: authUserId,
    full_name: fullName,
    username: normalizedUsername,
    email: normalizedEmail,
    role: draft.role,
    active: true,
    last_login_at: existingProfile?.last_login_at ?? new Date().toISOString(),
  };

  if (existingProfile) {
    const updateResult = await client.from("users").update(profilePayload).eq("id", existingProfile.id);
    ensureData(updateResult.data ?? [], updateResult.error);
  } else {
    const insertResult = await client.from("users").insert({
      ...profilePayload,
      created_at: new Date().toISOString(),
    });
    ensureData(insertResult.data ?? [], insertResult.error);
  }

  await insertSupabaseAuditLog(client, {
    action: existingProfile ? "update" : "create",
    target_table: "users",
    target_id: existingProfile?.id ?? options?.localUserId ?? null,
    details: `${existingProfile ? "Liaison" : "Creation"} utilisateur ${normalizedEmail}`,
  });

  return {
    authUserId,
    fullName,
    normalizedEmail,
    normalizedUsername,
    password,
  };
}

function isRecoverableSupabaseSignUpError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("already") ||
    normalized.includes("registered") ||
    normalized.includes("security purposes") ||
    normalized.includes("after ") ||
    normalized.includes("too many requests")
  );
}

async function authenticateWithSupabase(draft: LoginDraft): Promise<{ profile: AppUser; authUserId: string } | null> {
  const client = getSupabaseClient();
  const identifier = draft.identifier.trim().toLowerCase();
  const password = draft.password.trim();

  if (!identifier || !password) {
    return null;
  }

  let loginEmail = identifier;

  if (!identifier.includes("@")) {
    const lookupResult = await client.rpc("find_login_user", { p_identifier: identifier });
    const lookupRows = ensureData(lookupResult.data, lookupResult.error) as Array<{ email: string | null; active: boolean }>;
    const lookupUser = lookupRows[0];

    if (!lookupUser?.email || !lookupUser.active) {
      return null;
    }

    loginEmail = lookupUser.email.toLowerCase();
  }

  const signInResult = await client.auth.signInWithPassword({
    email: loginEmail,
    password,
  });

  if (signInResult.error || !signInResult.data.user?.id) {
    return null;
  }

  const profile = await getSupabaseSessionProfile();
  if (!profile) {
    return null;
  }

  return {
    profile,
    authUserId: signInResult.data.user.id,
  };
}

async function getSupabaseSessionProfile() {
  const client = getSupabaseClient();
  const sessionResult = await client.auth.getSession();
  const session = sessionResult.data.session;

  if (!session?.user) {
    return null;
  }

  const authUser = session.user;
  let profileResult = await client
    .from("users")
    .select("id, auth_user_id, full_name, username, email, role, active, created_at, last_login_at")
    .eq("auth_user_id", authUser.id)
    .maybeSingle();

  let profile = profileResult.data as SupabaseUserRow | null;

  if (profileResult.error) {
    throw new Error(profileResult.error.message || "Impossible de recuperer le profil utilisateur.");
  }

  if (!profile && authUser.email) {
    const linkResult = await client.rpc("link_authenticated_user", { p_email: authUser.email.toLowerCase() });
    const linkedRows = ensureData(linkResult.data, linkResult.error) as SupabaseUserRow[];
    profile = linkedRows[0] ?? null;
  }

  if (!profile) {
    await client.auth.signOut();
    throw new Error("Aucun profil applicatif n'est lie a ce compte Supabase.");
  }

  if (!profile.active) {
    await client.auth.signOut();
    throw new Error("Ce compte utilisateur est desactive.");
  }

  const touchResult = await client.rpc("touch_last_login");
  const touchedRows = ensureData(touchResult.data, touchResult.error) as SupabaseUserRow[];

  if (touchedRows[0]) {
    profile = touchedRows[0];
  }

  return mapSupabaseUser(profile);
}

async function ensureSuperAdminAccessForInventoryCycle() {
  if (window.desktopApi) {
    return;
  }

  if (isSupabaseEnabled()) {
    const profile = await getSupabaseSessionProfile();
    if (profile?.role !== "Super admin") {
      throw new Error("Seul le super administrateur peut effectuer cette action.");
    }
    return;
  }

  const activeUserId = Number(window.sessionStorage.getItem(webSessionStorageKey) ?? "0");
  const users = loadJson("walikale-web-users", webSeedUsers);
  const activeUser = users.find((user) => user.id === activeUserId) ?? null;

  if (activeUser?.role !== "Super admin") {
    throw new Error("Seul le super administrateur peut effectuer cette action.");
  }
}

/** Sale sent without a clear answer: sending it again must not count it twice. */
let unconfirmedSale: { draft: string; uid: string; at: number } | null = null;
const UNCONFIRMED_SALE_MS = 10 * 60_000;

/** Records the whole sale in one server call: invoice, lines, stock and history together, or nothing. */
async function recordSupabaseSale(client: ReturnType<typeof getSupabaseClient>, draftKey: string, sale: Record<string, unknown>) {
  const isRepeat = unconfirmedSale !== null && unconfirmedSale.draft === draftKey && Date.now() - unconfirmedSale.at < UNCONFIRMED_SALE_MS;
  const uid = isRepeat && unconfirmedSale ? unconfirmedSale.uid : crypto.randomUUID();
  unconfirmedSale = { draft: draftKey, uid, at: Date.now() };

  const send = () => client.rpc("record_web_sale", { p_sale: { uid, ...sale } });
  let result = await send();
  if (result.error && isNetworkErrorMessage(result.error.message)) {
    // The sale may have been saved just before the cut: the server recognises the same uid.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    result = await send();
  }
  if (!result.error) {
    unconfirmedSale = null;
    return;
  }

  const message = result.error.message;
  if (isNetworkErrorMessage(message)) {
    throw new Error("Internet est coupe. Quand il revient, appuyez de nouveau sur le bouton : la vente ne sera pas comptee deux fois.");
  }
  unconfirmedSale = null;
  if (/record_web_sale|schema cache|could not find/i.test(message)) {
    throw new Error("Supabase n'est pas a jour : executez database/supabase-fiabilite-migration.sql dans Supabase > SQL Editor.");
  }
  throw new Error(message || "La vente n'a pas pu etre enregistree.");
}

function findOrCreateWebSaleClient(clients: Client[], name: string): Client | undefined {
  if (!name) {
    return undefined;
  }

  const existing = clients.find((item) => item.name.trim().toLowerCase() === name.toLowerCase());
  if (existing) {
    return existing;
  }

  const created: Client = { id: Date.now(), name, phone: "", address: "", email: "", createdAt: new Date().toISOString() };
  clients.push(created);
  localStorage.setItem("walikale-web-clients", JSON.stringify(clients));
  return created;
}

async function ensureSuperAdminAccess(message: string) {
  if (window.desktopApi) {
    return;
  }

  if (isSupabaseEnabled()) {
    const profile = await getSupabaseSessionProfile();
    if (profile?.role !== "Super admin") {
      throw new Error(message);
    }
    return;
  }

  const activeUserId = Number(window.sessionStorage.getItem(webSessionStorageKey) ?? "0");
  const users = loadJson("walikale-web-users", webSeedUsers);
  const activeUser = users.find((user) => user.id === activeUserId) ?? null;

  if (activeUser?.role !== "Super admin") {
    throw new Error(message);
  }
}

async function runDesktopRowSync(options: { pullOnly: boolean }): Promise<SyncStatus> {
  if (!window.desktopApi) {
    throw new Error("La synchronisation locale est reservee a l'application desktop.");
  }

  if (!supabase) {
    throw new Error("Supabase n'est pas configure sur cette application.");
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("Aucune connexion internet disponible pour la synchronisation.");
  }

  const desktopApi = window.desktopApi;
  // New PC without a device code yet: it can already receive the shop's data, but not send.
  const { deviceCode } = await desktopApi.rowSyncGetState();
  try {
    const client = await ensureDesktopSupabaseSession();
    const report = await runRowSync(client, desktopApi, {
      pullOnly: options.pullOnly || !deviceCode,
      pushUsers: async (usernames) => {
        // Users go through the login-account flow (cloud account creation), not a plain upsert.
        const snapshot = (await desktopApi.exportSyncSnapshot()) as SyncSnapshot;
        const wanted = new Set(usernames.map((username) => username.toLowerCase()));
        await syncUsersToSupabase((snapshot.users ?? []).filter((user) => wanted.has(String(user.username ?? "").toLowerCase())));
      },
    });

    // After the rows: the document is only useful once its order is in the cloud.
    if (!options.pullOnly && deviceCode) {
      report.failures.push(...(await transferOrderFiles(client, desktopApi)));
    }
    report.failures.push(...(await syncDocumentMarks(client, desktopApi, { push: !options.pullOnly && Boolean(deviceCode) })));

    if (report.failures.length > 0) {
      const shown = report.failures.slice(0, 3).join(" | ");
      const more = report.failures.length > 3 ? ` (+${report.failures.length - 3} autre(s))` : "";
      throw new Error(`Synchronisation partielle : ${report.pushed} element(s) envoye(s), mais certains restent en attente. ${shown}${more}`);
    }
  } catch (error) {
    throw normalizeSupabaseSyncError(error);
  }

  if (!deviceCode && !options.pullOnly) {
    throw new Error(
      "Les donnees du cloud ont ete recuperees. Pour envoyer les changements de ce PC, le super administrateur doit d'abord definir son code poste (P1, P2...) dans Stock initial."
    );
  }

  return repository.getSyncStatus();
}

export const repository = {
  isDesktop: Boolean(window.desktopApi),
  hasSupabaseConfig,

  async getSyncStatus(): Promise<SyncStatus> {
    if (!window.desktopApi) {
      return {
        available: false,
        online: typeof navigator !== "undefined" ? navigator.onLine : true,
        lastSyncedAt: null,
        pendingChanges: 0,
      };
    }

    const localStatus = await window.desktopApi.getSyncStatus();

    return {
      ...localStatus,
      available: Boolean(supabase),
      online: typeof navigator !== "undefined" ? navigator.onLine : true,
    };
  },

  async getPendingSyncOverview(): Promise<SyncPendingOverview> {
    if (!window.desktopApi) {
      return {
        buckets: [],
        latestChangedAt: null,
      };
    }

    const overview = await window.desktopApi.getPendingSyncOverview();
    return {
      ...overview,
      buckets: groupSyncBuckets(overview.buckets),
    };
  },

  async getSyncConflictPreview(): Promise<SyncConflictPreview> {
    try {
      if (!window.desktopApi) {
        throw new Error("Apercu de conflit reserve a l'application desktop.");
      }

      if (!supabase) {
        throw new Error("Supabase n'est pas configure sur cette application.");
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        throw new Error("Connexion internet indisponible pour analyser le conflit.");
      }

      await assertSupabaseSyncSchema();
      const localStatus = await window.desktopApi.getSyncStatus();
      const cloudLastChangeAt = await getCloudLastChangeAt();
      return getSyncConflictPreviewFromSupabaseAndDesktop(localStatus, cloudLastChangeAt);
    } catch (error) {
      throw normalizeSupabaseSyncError(error);
    }
  },

  /**
   * Row-level sync: receives the other devices' changes, then sends this PC's changes.
   * Several PCs and the web can work at the same time; the most recent change wins.
   * (The arguments of the former full-replace sync are no longer needed and are ignored.)
   */
  async syncDesktopToCloud(_forcePush = false, _selectedBucketKeys?: string[]): Promise<SyncStatus> {
    return runDesktopRowSync({ pullOnly: false });
  },

  /** Number of the latest change in the cloud (one light request), or null when it is not available. */
  async getCloudVersion(): Promise<number | null> {
    if (!window.desktopApi || !supabase) {
      return null;
    }
    const client = await ensureDesktopSupabaseSession();
    const result = await client.rpc("row_sync_latest_version");
    if (result.error) {
      if (isNetworkErrorMessage(result.error.message)) throw new Error(result.error.message);
      return null;
    }
    return Number(result.data);
  },

  async pullCloudToDesktop(): Promise<SyncStatus> {
    return runDesktopRowSync({ pullOnly: true });
  },

  async listProducts(): Promise<Product[]> {
    if (window.desktopApi) {
      return window.desktopApi.listProducts();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const productsResult = await client
        .from("products")
        .select("id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier, updated_at, pack_label, pack_size, pack_price")
        .order("updated_at", { ascending: false });
      const stockResult = await client
        .from("current_stock_view")
        .select("product_id, current_stock");

      const products = ensureData(productsResult.data, productsResult.error) as SupabaseProductRow[];
      const stocks = ensureData(stockResult.data, stockResult.error) as Array<{ product_id: number; current_stock: number }>;
      const stockMap = new Map(stocks.map((row) => [row.product_id, Number(row.current_stock)]));

      return products.map((row) => mapSupabaseProduct(row, stockMap.get(row.id) ?? 0));
    }

    return loadJson("walikale-web-products", webSeedProducts);
  },

  async saveProduct(draft: ProductDraft): Promise<Product[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveProduct(draft);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const profile = await getSupabaseSessionProfile();
      try {
        const sequenceSyncResult = await client.rpc("sync_identity_sequences");
        ensureOptionalData(sequenceSyncResult.data, sequenceSyncResult.error);
      } catch {
        // Compatibility: older Supabase projects may not yet have the helper function.
      }
      const cycleId = await getCurrentSupabaseInventoryCycleId();
      const trimmedName = draft.name.trim();
      const trimmedSupplier = draft.supplier.trim();
      const normalizedProduct = {
        code: draft.code?.trim() || buildNextProductCode(draft.category?.trim() || "Papeterie", await this.listProducts()),
        name: trimmedName,
        category: draft.category?.trim() || "Papeterie",
        purchase_price: Number(draft.purchasePrice),
        selling_price: Number(draft.sellingPrice),
        unit: draft.unit?.trim() || "piece",
        alert_threshold: Number(draft.alertThreshold ?? 0),
        supplier: trimmedSupplier,
      };

      const existingResult = await client
        .from("products")
        .select("id, name, code, category, purchase_price, selling_price, unit, alert_threshold, supplier")
        .ilike("name", trimmedName)
        .limit(1)
        .maybeSingle();
      if (existingResult.error) {
        throw new Error(existingResult.error.message || "Impossible de verifier le produit existant.");
      }
      const existing = existingResult.data as {
        id: number;
        name: string;
        code: string;
        category: string;
        purchase_price: number;
        selling_price: number;
        unit: string;
        alert_threshold: number;
        supplier: string;
      } | null;

      if (existing) {
        const isSuperAdmin = profile?.role === "Super admin";
        const lotNumber = draft.replenishmentLotNumber?.trim() ?? "";
        if (!lotNumber) {
          throw new Error("Le numero de lot est obligatoire pour chaque approvisionnement.");
        }
        const replenishmentPurchasePrice = isSuperAdmin
          ? Number(draft.purchasePrice)
          : Number(existing.purchase_price);
        if (!isSuperAdmin) {
          // Desktop and web follow the same rule: only the super-admin controls costs.
          normalizedProduct.purchase_price = replenishmentPurchasePrice;
        }
        const isMetadataChanged =
          existing.code !== normalizedProduct.code ||
          existing.name !== normalizedProduct.name ||
          existing.category !== normalizedProduct.category ||
          Number(existing.purchase_price) !== Number(normalizedProduct.purchase_price) ||
          Number(existing.selling_price) !== Number(normalizedProduct.selling_price) ||
          existing.unit !== normalizedProduct.unit ||
          Number(existing.alert_threshold) !== Number(normalizedProduct.alert_threshold) ||
          existing.supplier !== normalizedProduct.supplier;

        if (isMetadataChanged && profile?.role !== "Super admin") {
          throw new Error("Seul le super administrateur peut modifier un produit existant.");
        }

        const updateResult = await client
          .from("products")
          .update(normalizedProduct)
          .eq("id", existing.id);
        ensureData(updateResult.data ?? [], updateResult.error);

        const replenishmentResult = await client
          .from("replenishments")
          .insert({
            product_id: existing.id,
            quantity: Number(draft.quantity),
            purchase_price: replenishmentPurchasePrice,
            supplier: trimmedSupplier,
            lot_number: lotNumber,
            cycle_id: cycleId,
            note: "Reapprovisionnement",
          })
          .select("id")
          .single();
        const replenishment = ensureData(replenishmentResult.data, replenishmentResult.error) as { id: number };

        const stockMovementResult = await client.from("stock_movements").insert({
          product_id: existing.id,
          movement_type: "reapprovisionnement",
          quantity: Number(draft.quantity),
          source_table: "replenishments",
          source_id: replenishment.id,
          cycle_id: cycleId,
        });
        ensureData(stockMovementResult.data ?? [], stockMovementResult.error);

        await insertSupabaseAuditLog(client, {
          action: "update",
          target_table: "products",
          target_id: existing.id,
          details: `Mise a jour produit ${trimmedName}`,
        });
      } else {
        const pack = normalizePackSettings(draft);
        const insertResult = await client
          .from("products")
          .insert({ ...normalizedProduct, pack_label: pack.packLabel, pack_size: pack.packSize, pack_price: pack.packPrice })
          .select("id")
          .single();
        const insertedProduct = ensureData(insertResult.data, insertResult.error) as { id: number };

        const initialStockResult = await client
          .from("initial_stocks")
          .insert({
            product_id: insertedProduct.id,
            quantity: Number(draft.quantity),
            purchase_price: Number(draft.purchasePrice),
            cycle_id: cycleId,
            note: "Stock initial",
          })
          .select("id")
          .single();
        const initialStock = ensureData(initialStockResult.data, initialStockResult.error) as { id: number };

        const stockMovementResult = await client.from("stock_movements").insert({
          product_id: insertedProduct.id,
          movement_type: "stock_initial",
          quantity: Number(draft.quantity),
          source_table: "initial_stocks",
          source_id: initialStock.id,
          cycle_id: cycleId,
        });
        ensureData(stockMovementResult.data ?? [], stockMovementResult.error);

        await insertSupabaseAuditLog(client, {
          action: "create",
          target_table: "products",
          target_id: insertedProduct.id,
          details: `Creation produit ${trimmedName}`,
        });
      }

      return this.listProducts();
    }

    const products = loadJson("walikale-web-products", webSeedProducts);
    const history = loadJson("walikale-web-history", webSeedHistory);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    const activeUserId = Number(window.sessionStorage.getItem(webSessionStorageKey) ?? "0");
    const webUsers = loadJson("walikale-web-users", webSeedUsers);
    const activeUser = webUsers.find((user) => user.id === activeUserId) ?? null;
    const existing = products.find((item) => item.name.toLowerCase() === draft.name.toLowerCase());

    if (existing) {
      const isMetadataChanged =
        existing.code !== (draft.code || existing.code) ||
        existing.category !== (draft.category || existing.category) ||
        Number(existing.purchasePrice) !== Number(draft.purchasePrice) ||
        Number(existing.sellingPrice) !== Number(draft.sellingPrice) ||
        existing.unit !== (draft.unit || existing.unit) ||
        Number(existing.alertThreshold) !== Number(draft.alertThreshold ?? existing.alertThreshold) ||
        existing.supplier !== draft.supplier;

      if (isMetadataChanged && activeUser?.role !== "Super admin") {
        throw new Error("Seul le super administrateur peut modifier un produit existant.");
      }

      existing.code = draft.code || existing.code;
      existing.category = draft.category || existing.category;
      existing.purchasePrice = draft.purchasePrice;
      existing.sellingPrice = draft.sellingPrice;
      existing.quantity = draft.quantity;
      existing.unit = draft.unit || existing.unit;
      existing.alertThreshold = draft.alertThreshold ?? existing.alertThreshold;
      existing.supplier = draft.supplier;
      existing.updatedAt = new Date().toISOString();
    } else {
      products.unshift({
        id: Date.now(),
        code: draft.code || buildNextProductCode(draft.category || "Papeterie", products),
        name: draft.name,
        category: draft.category || "Papeterie",
        purchasePrice: draft.purchasePrice,
        sellingPrice: draft.sellingPrice,
        quantity: draft.quantity,
        unit: draft.unit || "piece",
        alertThreshold: draft.alertThreshold ?? 0,
        supplier: draft.supplier,
        updatedAt: new Date().toISOString(),
        ...normalizePackSettings(draft),
      });
    }

    history.unshift({
      id: Date.now(),
      date: new Date().toLocaleDateString("fr-FR"),
      product: draft.name,
      quantity: draft.quantity,
      supplier: draft.supplier,
      purchasePrice: draft.purchasePrice,
      sellingPrice: draft.sellingPrice,
      amount: draft.purchasePrice * draft.quantity,
      lotNumber: draft.replenishmentLotNumber?.trim() || undefined,
      movementType: existing ? "reapprovisionnement" : "stock_initial",
    });

    persistWeb(products, history);
    activityHistory.unshift({
      id: Date.now() + 1,
      date: new Date().toLocaleString("fr-FR"),
      action: existing ? "Mise a jour" : "Creation",
      target: existing ? `Produit #${existing.id}` : "Produit",
      details: `${existing ? "Mise a jour" : "Creation"} produit ${draft.name}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return products;
  },

  async deleteProduct(id: number): Promise<Product[]> {
    if (window.desktopApi) {
      return window.desktopApi.deleteProduct(id);
    }

    if (isSupabaseEnabled()) {
      await ensureSuperAdminAccess("Seul le super administrateur peut supprimer un produit.");
      const client = getSupabaseClient();
      await insertSupabaseAuditLog(client, {
        action: "delete",
        target_table: "products",
        target_id: id,
        details: "Suppression produit",
      });

      const deleteResult = await client.from("products").delete().eq("id", id);
      ensureData(deleteResult.data ?? [], deleteResult.error);
      return this.listProducts();
    }

    await ensureSuperAdminAccess("Seul le super administrateur peut supprimer un produit.");
    const products = loadJson("walikale-web-products", webSeedProducts).filter((item) => item.id !== id);
    const history = loadJson("walikale-web-history", webSeedHistory);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    persistWeb(products, history);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Suppression",
      target: `Produit #${id}`,
      details: "Suppression produit",
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return products;
  },

  async updateProductDetails(id: number, draft: ProductDetailsDraft): Promise<Product[]> {
    if (window.desktopApi) {
      return window.desktopApi.updateProductDetails(id, draft);
    }

    await ensureSuperAdminAccess("Seul le super administrateur peut modifier un produit.");
    const details = normalizeProductDetails(draft);
    const pack = normalizePackSettings(draft);

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const nameResult = await client.from("products").select("id").ilike("name", details.name).neq("id", id).limit(1);
      if ((ensureData(nameResult.data, nameResult.error) as unknown[]).length > 0) {
        throw new Error(`Un autre produit s'appelle deja "${details.name}".`);
      }
      const codeResult = await client.from("products").select("id").eq("code", details.code).neq("id", id).limit(1);
      if ((ensureData(codeResult.data, codeResult.error) as unknown[]).length > 0) {
        throw new Error(`Le code ${details.code} est deja utilise par un autre produit.`);
      }

      const updateResult = await client
        .from("products")
        .update({
          code: details.code,
          name: details.name,
          category: details.category,
          purchase_price: details.purchasePrice,
          selling_price: details.sellingPrice,
          unit: details.unit,
          alert_threshold: details.alertThreshold,
          supplier: details.supplier,
          updated_at: new Date().toISOString(),
          pack_label: pack.packLabel,
          pack_size: pack.packSize,
          pack_price: pack.packPrice,
        })
        .eq("id", id)
        .select("id");
      if ((ensureData(updateResult.data, updateResult.error) as unknown[]).length === 0) {
        throw new Error("Ce produit n'existe plus.");
      }
      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "products",
        target_id: id,
        details: `Modification produit ${details.name}`,
      });
      return this.listProducts();
    }

    const products = loadJson("walikale-web-products", webSeedProducts);
    const product = products.find((item) => item.id === id);
    if (!product) {
      throw new Error("Ce produit n'existe plus.");
    }
    if (products.some((item) => item.id !== id && item.name.toLowerCase() === details.name.toLowerCase())) {
      throw new Error(`Un autre produit s'appelle deja "${details.name}".`);
    }
    if (products.some((item) => item.id !== id && item.code === details.code)) {
      throw new Error(`Le code ${details.code} est deja utilise par un autre produit.`);
    }
    const history = loadJson("walikale-web-history", webSeedHistory).map((entry) =>
      entry.product === product.name ? { ...entry, product: details.name } : entry
    );
    Object.assign(product, details, { updatedAt: new Date().toISOString() });
    persistWeb(products, history);
    return products;
  },

  async listInitialStocks(): Promise<InitialStockItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.listInitialStocks();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const cycleId = await getCurrentSupabaseInventoryCycleId();
      const result = await client.from("initial_stocks").select("product_id, quantity").eq("cycle_id", cycleId);
      const rows = ensureData(result.data, result.error) as Array<{ product_id: number; quantity: number }>;
      const totals = new Map<number, number>();
      rows.forEach((row) => totals.set(row.product_id, (totals.get(row.product_id) ?? 0) + Number(row.quantity)));
      return [...totals].map(([productId, quantity]) => ({ productId, quantity }));
    }

    const products = loadJson("walikale-web-products", webSeedProducts);
    const history = loadJson("walikale-web-history", webSeedHistory);
    return products.map((product) => ({
      productId: product.id,
      quantity: history
        .filter((entry) => entry.product === product.name && entry.movementType === "stock_initial")
        .reduce((sum, entry) => sum + entry.quantity, 0),
    }));
  },

  /** Sets a product's initial stock for the current cycle; the old and new values are kept in the activity history. */
  async correctInitialStock(draft: InitialStockCorrectionDraft): Promise<InitialStockItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.correctInitialStock(draft);
    }

    await ensureSuperAdminAccess("Seul le super administrateur peut corriger le stock initial.");
    const quantity = Number(draft.quantity);
    const reason = draft.reason?.trim() ?? "";
    validateInitialStockCorrection(quantity, reason);

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const productResult = await client
        .from("products")
        .select("id, name, unit, purchase_price")
        .eq("id", draft.productId)
        .maybeSingle();
      const product = ensureOptionalData(productResult.data, productResult.error) as
        | { id: number; name: string; unit: string; purchase_price: number }
        | null;
      if (!product) {
        throw new Error("Ce produit n'existe plus.");
      }

      const cycleId = await getCurrentSupabaseInventoryCycleId();
      const rowsResult = await client
        .from("initial_stocks")
        .select("id, quantity")
        .eq("product_id", product.id)
        .eq("cycle_id", cycleId)
        .order("id", { ascending: true });
      const rows = ensureData(rowsResult.data, rowsResult.error) as Array<{ id: number; quantity: number }>;
      const previous = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
      const stockResult = await client
        .from("current_stock_view")
        .select("current_stock")
        .eq("product_id", product.id)
        .maybeSingle();
      const stock = ensureOptionalData(stockResult.data, stockResult.error) as { current_stock: number } | null;
      checkCorrectedStock(product.name, previous, quantity, Number(stock?.current_stock ?? 0));

      if (rows.length === 0) {
        const insertResult = await client
          .from("initial_stocks")
          .insert({ product_id: product.id, quantity, purchase_price: product.purchase_price, cycle_id: cycleId, note: "Stock initial" })
          .select("id")
          .single();
        const inserted = ensureData(insertResult.data, insertResult.error) as { id: number };
        rows.push({ id: inserted.id, quantity: 0 });
      }

      // Normally one row per product. Two PCs that created the same product each recorded one:
      // the first keeps the corrected quantity, the others go to 0.
      for (const [index, row] of rows.entries()) {
        const rowQuantity = index === 0 ? quantity : 0;
        const stockRowResult = await client.from("initial_stocks").update({ quantity: rowQuantity }).eq("id", row.id);
        ensureData(stockRowResult.data ?? [], stockRowResult.error);
        const movementResult = await client
          .from("stock_movements")
          .update({ quantity: rowQuantity })
          .eq("source_table", "initial_stocks")
          .eq("source_id", row.id)
          .eq("movement_type", "stock_initial")
          .select("id");
        const updatedMovements = ensureData(movementResult.data, movementResult.error) as unknown[];
        if (updatedMovements.length === 0 && rowQuantity !== 0) {
          const insertMovement = await client.from("stock_movements").insert({
            product_id: product.id,
            movement_type: "stock_initial",
            quantity: rowQuantity,
            source_table: "initial_stocks",
            source_id: row.id,
            cycle_id: cycleId,
          });
          ensureData(insertMovement.data ?? [], insertMovement.error);
        }
      }

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "initial_stocks",
        target_id: rows[0].id,
        details: describeInitialStockCorrection(product.name, product.unit, previous, quantity, reason),
      });
      return this.listInitialStocks();
    }

    const products = loadJson("walikale-web-products", webSeedProducts);
    const product = products.find((item) => item.id === draft.productId);
    if (!product) {
      throw new Error("Ce produit n'existe plus.");
    }
    const history = loadJson("walikale-web-history", webSeedHistory);
    const initialEntries = history.filter((entry) => entry.product === product.name && entry.movementType === "stock_initial");
    const previous = initialEntries.reduce((sum, entry) => sum + entry.quantity, 0);
    checkCorrectedStock(product.name, previous, quantity, product.quantity);
    initialEntries.forEach((entry, index) => {
      entry.quantity = index === 0 ? quantity : 0;
    });
    if (initialEntries.length === 0) {
      history.unshift({
        id: Date.now(),
        date: new Date().toLocaleDateString("fr-FR"),
        product: product.name,
        quantity,
        supplier: product.supplier,
        purchasePrice: product.purchasePrice,
        sellingPrice: product.sellingPrice,
        amount: product.purchasePrice * quantity,
        movementType: "stock_initial",
      });
    }
    product.quantity += quantity - previous;
    persistWeb(products, history);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now() + 1,
      date: new Date().toLocaleString("fr-FR"),
      action: "Mise a jour",
      target: `Produit #${product.id}`,
      details: describeInitialStockCorrection(product.name, product.unit, previous, quantity, reason),
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return this.listInitialStocks();
  },

  async listServices(): Promise<Service[]> {
    if (window.desktopApi) {
      return window.desktopApi.listServices();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("services")
        .select("id, name, category, unit_price, description, active, created_at, updated_at")
        .order("updated_at", { ascending: false });
      const rows = ensureData(result.data, result.error) as SupabaseServiceRow[];
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        unitPrice: Number(row.unit_price),
        description: row.description,
        active: row.active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    }

    return loadJson("walikale-web-services", webSeedServices);
  },

  async saveService(draft: ServiceDraft): Promise<Service[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveService(draft);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const normalizedName = draft.name.trim();
      const normalizedCategory = draft.category.trim() || "Service general";
      const normalizedDescription = draft.description.trim();
      const unitPrice = Number(draft.unitPrice);

      if (!normalizedName) {
        throw new Error("Le nom du service est obligatoire.");
      }

      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new Error("Le prix du service doit etre superieur a zero.");
      }

      const existingResult = await client.from("services").select("id").ilike("name", normalizedName).limit(1).maybeSingle();
      const existing = ensureOptionalData(existingResult.data, existingResult.error) as { id: number } | null;

      if (existing) {
        const updateResult = await client
          .from("services")
          .update({
            category: normalizedCategory,
            unit_price: unitPrice,
            description: normalizedDescription,
            active: draft.active !== false,
          })
          .eq("id", existing.id);
        ensureData(updateResult.data ?? [], updateResult.error);

        await insertSupabaseAuditLog(client, {
          action: "update",
          target_table: "services",
          target_id: existing.id,
          details: `Mise a jour service ${normalizedName}`,
        });
      } else {
        const insertResult = await client
          .from("services")
          .insert({
            name: normalizedName,
            category: normalizedCategory,
            unit_price: unitPrice,
            description: normalizedDescription,
            active: draft.active !== false,
          })
          .select("id")
          .single();
        const inserted = ensureData(insertResult.data, insertResult.error) as { id: number };

        await insertSupabaseAuditLog(client, {
          action: "create",
          target_table: "services",
          target_id: inserted.id,
          details: `Creation service ${normalizedName}`,
        });
      }

      return this.listServices();
    }

    const services = loadJson("walikale-web-services", webSeedServices);
    const normalizedName = draft.name.trim();
    const existing = services.find((item) => item.name.toLowerCase() === normalizedName.toLowerCase());

    if (existing) {
      existing.category = draft.category.trim() || "Service general";
      existing.unitPrice = Number(draft.unitPrice);
      existing.description = draft.description.trim();
      existing.active = draft.active !== false;
      existing.updatedAt = new Date().toISOString();
    } else {
      services.unshift({
        id: Date.now(),
        name: normalizedName,
        category: draft.category.trim() || "Service general",
        unitPrice: Number(draft.unitPrice),
        description: draft.description.trim(),
        active: draft.active !== false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    persistWebServices(services);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: existing ? "Mise a jour" : "Creation",
      target: "Service",
      details: `${existing ? "Mise a jour" : "Creation"} service ${normalizedName}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return services;
  },

  async listCybercafeTariffs(): Promise<CybercafeTariff[]> {
    if (window.desktopApi) return window.desktopApi.listCybercafeTariffs();

    if (isSupabaseEnabled()) {
      const result = await getSupabaseClient()
        .from("cybercafe_tariffs")
        .select("id, name, unit_price, active, created_at, updated_at")
        .order("active", { ascending: false })
        .order("unit_price", { ascending: true });
      const rows = ensureData(result.data, result.error) as SupabaseCybercafeTariffRow[];
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        unitPrice: Number(row.unit_price),
        active: row.active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    }

    return loadJson("walikale-web-cybercafe-tariffs", webSeedCybercafeTariffs);
  },

  async saveCybercafeTariff(draft: CybercafeTariffDraft): Promise<CybercafeTariff[]> {
    if (window.desktopApi) return window.desktopApi.saveCybercafeTariff(draft);

    const name = draft.name.trim();
    const unitPrice = Number(draft.unitPrice);
    if (!name) throw new Error("Le nom du tarif cybercafe est obligatoire.");
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error("Le prix du tarif doit etre superieur a zero.");

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      let tariffId = draft.id;
      if (draft.id) {
        const result = await client
          .from("cybercafe_tariffs")
          .update({ name, unit_price: unitPrice, active: draft.active !== false })
          .eq("id", draft.id);
        ensureData(result.data ?? [], result.error);
      } else {
        const result = await client
          .from("cybercafe_tariffs")
          .insert({ name, unit_price: unitPrice, active: draft.active !== false })
          .select("id")
          .single();
        tariffId = (ensureData(result.data, result.error) as { id: number }).id;
      }
      await insertSupabaseAuditLog(client, {
        action: draft.id ? "update" : "create",
        target_table: "cybercafe_tariffs",
        target_id: tariffId ?? 0,
        details: `${draft.id ? "Mise a jour" : "Creation"} tarif cybercafe ${name}`,
      });
      return this.listCybercafeTariffs();
    }

    const tariffs = loadJson("walikale-web-cybercafe-tariffs", webSeedCybercafeTariffs);
    const existing = tariffs.find((item) => item.id === draft.id);
    if (existing) {
      existing.name = name;
      existing.unitPrice = unitPrice;
      existing.active = draft.active !== false;
      existing.updatedAt = new Date().toISOString();
    } else {
      tariffs.unshift({ id: Date.now(), name, unitPrice, active: draft.active !== false, createdAt: now, updatedAt: now });
    }
    localStorage.setItem("walikale-web-cybercafe-tariffs", JSON.stringify(tariffs));
    return tariffs;
  },

  async listCybercafeSales(): Promise<CybercafeSale[]> {
    if (window.desktopApi) return window.desktopApi.listCybercafeSales();

    if (isSupabaseEnabled()) {
      const result = await fetchAllRows((from, to) =>
        getSupabaseClient()
          .from("cybercafe_sales")
          .select("id, tariff_id, quantity, unit_price, total_amount, sold_at, payment_method, note, tariff:cybercafe_tariffs(name), user:users(full_name)")
          .order("sold_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      );
      const rows = ensureData(result.data, result.error) as SupabaseCybercafeSaleRow[];
      return rows.map((row) => ({
        id: row.id,
        tariffId: row.tariff_id,
        tariffName: relationFirst(row.tariff)?.name ?? "Tarif cybercafe",
        unitPrice: Number(row.unit_price),
        quantity: row.quantity,
        amount: Number(row.total_amount),
        date: formatFrenchDate(row.sold_at),
        paymentMethod: row.payment_method,
        note: row.note ?? "",
        userName: relationFirst(row.user)?.full_name ?? "Utilisateur",
      }));
    }

    return loadJson<CybercafeSale[]>("walikale-web-cybercafe-sales", []);
  },

  async createCybercafeSale(draft: CybercafeSaleDraft): Promise<CybercafeSale[]> {
    if (window.desktopApi) return window.desktopApi.createCybercafeSale(draft);

    const quantity = Number(draft.quantity || 1);
    const amount = Number(draft.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Le montant de caisse doit etre superieur a zero.");
    const tariffs = await this.listCybercafeTariffs();
    const tariff = tariffs.find((item) => item.name === "Caisse cybercafe journaliere" && item.active);
    if (!tariff) throw new Error("La caisse journaliere Cybercafe n'est pas configuree. Executez la migration Supabase.");

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("cybercafe_sales")
        .insert({
          tariff_id: tariff.id,
          quantity,
          unit_price: amount,
          total_amount: amount,
          sold_at: `${draft.date || new Date().toISOString().slice(0, 10)}T12:00:00.000Z`,
          payment_method: draft.paymentMethod || "Especes",
          note: draft.note.trim() || null,
        })
        .select("id")
        .single();
      const inserted = ensureData(result.data, result.error) as { id: number };
      await insertSupabaseAuditLog(client, {
        action: "create",
        target_table: "cybercafe_sales",
        target_id: inserted.id,
        details: `Caisse cybercafe journaliere : ${amount} FC`,
      });
      return this.listCybercafeSales();
    }

    const sales = loadJson<CybercafeSale[]>("walikale-web-cybercafe-sales", []);
    sales.unshift({
      id: Date.now(), tariffId: tariff.id, tariffName: tariff.name, unitPrice: amount, quantity,
      amount, date: formatFrenchDate(`${draft.date}T12:00:00.000Z`),
      paymentMethod: draft.paymentMethod || "Especes", note: draft.note.trim(), userName: "Utilisateur web",
    });
    localStorage.setItem("walikale-web-cybercafe-sales", JSON.stringify(sales));
    return sales;
  },

  async listMikhmonSales(): Promise<MikhmonSale[]> {
    if (window.desktopApi) return window.desktopApi.listMikhmonSales();
    if (isSupabaseEnabled()) {
      const result = await getSupabaseClient()
        .from("mikhmon_sales")
        .select("id, sold_at, username, profile, comment, amount")
        .order("sold_at", { ascending: false });
      const rows = ensureData(result.data, result.error) as SupabaseMikhmonSaleRow[];
      return rows.map((row) => ({ id: row.id, date: row.sold_at.slice(0, 10), time: row.sold_at.slice(11, 19), username: row.username, profile: row.profile, comment: row.comment, amount: Number(row.amount) }));
    }
    return loadJson<MikhmonSale[]>("walikale-web-mikhmon-sales", []);
  },

  async importMikhmonCsv(fileName: string, content: string): Promise<MikhmonImportSummary> {
    if (window.desktopApi) return window.desktopApi.importMikhmonCsv(fileName, content);
    const parsed = parseMikhmonCsv(content);
    const summary: MikhmonImportSummary = { imported: 0, skipped: 0, totalAmount: 0, ticketCount: 0, errors: parsed.errors };
    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      for (const row of parsed.rows) {
        const result = await client.from("mikhmon_sales").upsert({ ...row, source_file: fileName, imported_at: new Date().toISOString() }, { onConflict: "source_key", ignoreDuplicates: true }).select("id");
        const inserted = ensureData(result.data ?? [], result.error) as Array<{ id: number }>;
        if (inserted.length > 0) { summary.imported += 1; summary.ticketCount += 1; summary.totalAmount += row.amount; } else summary.skipped += 1;
      }
      await insertSupabaseAuditLog(client, { action: "import", target_table: "mikhmon_sales", target_id: 0, details: `Import Mikhmon ${fileName}: ${summary.imported} ticket(s), ${summary.totalAmount} FC` });
      return summary;
    }
    const existing = loadJson<MikhmonSale[]>("walikale-web-mikhmon-sales", []);
    const keys = new Set(existing.map((row) => `${row.date}|${row.time}|${row.username}|${row.profile}|${row.comment}|${row.amount}`));
    parsed.rows.forEach((row) => {
      if (keys.has(row.source_key)) { summary.skipped += 1; return; }
      existing.unshift({ id: Date.now() + summary.imported, date: row.sold_at.slice(0, 10), time: row.sold_at.slice(11, 19), username: row.username, profile: row.profile, comment: row.comment, amount: row.amount });
      summary.imported += 1; summary.ticketCount += 1; summary.totalAmount += row.amount;
    });
    localStorage.setItem("walikale-web-mikhmon-sales", JSON.stringify(existing));
    return summary;
  },

  async listSales(): Promise<SaleRecord[]> {
    if (window.desktopApi) {
      return window.desktopApi.listSales();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const salesResult = await fetchAllRows<SupabaseSaleRow>((from, to) =>
        client.from("sales").select(SUPABASE_SALE_COLUMNS).order("id", { ascending: false }).range(from, to)
      );
      const [itemsResult, serviceItemsResult, payments, cancellations] = await Promise.all([
        fetchAllRows((from, to) =>
          client
            .from("sale_items")
            .select("sale_id, quantity, pack_label, pack_count, line_total, product:products(name)")
            .order("id", { ascending: true })
            .range(from, to)
        ),
        fetchAllRows((from, to) =>
          client.from("sale_service_items").select("sale_id, quantity, line_total, service:services(name)").order("id", { ascending: true }).range(from, to)
        ),
        listSupabaseDebtPayments(),
        listSupabaseCancellations(),
      ]);
      const repaidBySale = sumRepaymentsBySale(payments);

      const salesRows = ensureData(salesResult.data, salesResult.error) as SupabaseSaleRow[];
      const itemsRows = ensureData(itemsResult.data, itemsResult.error) as Array<
        Pick<SupabaseSaleItemRow, "sale_id" | "quantity" | "pack_label" | "pack_count" | "line_total" | "product">
      >;
      const serviceItemsRows = ensureData(serviceItemsResult.data, serviceItemsResult.error) as Array<{
        sale_id: number;
        quantity: number;
        line_total: number;
        service?: { name: string | null } | Array<{ name: string | null }> | null;
      }>;
      // What each sale contains, for the "Detail" column of the sales list.
      type SoldLine = { productName: string; quantity: number; packLabel: string | null; packCount: number | null; lineTotal: number };
      const linesBySale = new Map<number, SoldLine[]>();
      const addLine = (saleId: number, line: SoldLine) => {
        const saleLines = linesBySale.get(saleId) ?? [];
        saleLines.push(line);
        linesBySale.set(saleId, saleLines);
      };
      itemsRows.forEach((row) => {
        addLine(row.sale_id, {
          productName: relationFirst(row.product)?.name ?? "Produit",
          quantity: Number(row.quantity),
          packLabel: row.pack_label ?? null,
          packCount: row.pack_count ?? null,
          lineTotal: Number(row.line_total),
        });
      });
      serviceItemsRows.forEach((row) => {
        addLine(row.sale_id, {
          productName: relationFirst(row.service)?.name ?? "Service",
          quantity: Number(row.quantity),
          packLabel: null,
          packCount: null,
          lineTotal: Number(row.line_total),
        });
      });

      return salesRows.map((row) => ({
        id: row.id,
        reference: row.reference,
        clientName: relationFirst(row.client)?.name ?? "Client comptoir",
        date: formatFrenchDate(row.sold_at),
        amount: Number(row.total_amount),
        paymentMethod: row.payment_method,
        itemsCount: linesBySale.get(row.id)?.length ?? 0,
        itemsSummary: summarizeSaleLines(linesBySale.get(row.id) ?? []),
        lines: (linesBySale.get(row.id) ?? []).map((line) => ({ name: line.productName, amount: line.lineTotal })),
        ...mapSupabaseSaleCredit(row, repaidBySale.get(row.id) ?? 0, cancellations.get(row.id) ?? null),
      }));
    }

    return loadJson<LegacySaleRecord[]>("walikale-web-sales", webSeedSales).map(withCashSaleDefaults);
  },

  async getSaleDetail(saleId: number): Promise<SaleDetail | null> {
    if (window.desktopApi) {
      return window.desktopApi.getSaleDetail(saleId);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const saleResult = await client
        .from("sales")
        .select(SUPABASE_SALE_COLUMNS)
        .eq("id", saleId)
        .maybeSingle();
      const sale = ensureOptionalData(saleResult.data, saleResult.error) as SupabaseSaleRow | null;

      if (!sale) {
        return null;
      }

      const itemsResult = await client
        .from("sale_items")
        .select("sale_id, product_id, quantity, unit_price, line_total, pack_label, pack_count, pack_size, product:products(name)")
        .eq("sale_id", saleId)
        .order("id", { ascending: true });
      const serviceItemsResult = await client
        .from("sale_service_items")
        .select("sale_id, service_id, quantity, unit_price, line_total, service:services(name, category)")
        .eq("sale_id", saleId)
        .order("id", { ascending: true });
      const items = ensureData(itemsResult.data, itemsResult.error) as SupabaseSaleItemRow[];
      const serviceItems = ensureData(serviceItemsResult.data, serviceItemsResult.error) as SupabaseSaleServiceItemRow[];
      const payments = isCreditPaymentMethod(sale.payment_method) ? await listSupabaseDebtPayments(sale.id) : [];
      const cancellation = (await listSupabaseCancellations(sale.id)).get(sale.id) ?? null;

      return {
        id: sale.id,
        reference: sale.reference,
        clientName: relationFirst(sale.client)?.name ?? "Client comptoir",
        date: formatFrenchDate(sale.sold_at),
        amount: Number(sale.total_amount),
        paymentMethod: sale.payment_method,
        invoiceCurrency: sale.invoice_currency === "USD" ? "USD" : "CDF",
        invoiceRate: Number(sale.invoice_rate) > 0 ? Number(sale.invoice_rate) : null,
        ...mapSupabaseSaleCredit(sale, payments.reduce((sum, payment) => sum + payment.amount, 0), cancellation),
        payments: payments.reverse(),
        items: [
          ...items.map((item) => ({
            lineType: "product" as const,
            productId: item.product_id,
            productName: relationFirst(item.product)?.name ?? "Produit",
            quantity: item.quantity,
            unitPrice: Number(item.unit_price),
            lineTotal: Number(item.line_total),
            packLabel: item.pack_label ?? null,
            packCount: item.pack_count ?? null,
            packSize: item.pack_size ?? null,
          })),
          ...serviceItems.map((item) => ({
            lineType: "service" as const,
            serviceId: item.service_id,
            productName: relationFirst(item.service)?.name ?? "Service",
            category: relationFirst(item.service)?.category ?? "Service",
            quantity: item.quantity,
            unitPrice: Number(item.unit_price),
            lineTotal: Number(item.line_total),
          })),
        ],
      };
    }

    const details = loadJson<SaleDetail[]>("walikale-web-sale-details", webSeedSaleDetails);
    const detail = details.find((item) => item.id === saleId);
    return detail ? { ...withCashSaleDefaults({ ...detail, itemsCount: detail.items.length }), payments: detail.payments ?? [] } : null;
  },

  async listClientDocumentProfiles(): Promise<ClientDocumentProfile[]> {
    if (window.desktopApi) {
      return window.desktopApi.listClientDocumentProfiles();
    }
    if (!isSupabaseEnabled()) {
      return [];
    }
    const result = await getSupabaseClient()
      .from("client_document_profiles")
      .select("id, client_key, client_name, rccm, id_nat, impot, phone")
      .order("client_name", { ascending: true });
    if (result.error && /does not exist|schema cache|could not find/i.test(result.error.message)) {
      throw new Error("Supabase n'est pas a jour : executez database/supabase-infos-client-migration.sql dans Supabase > SQL Editor.");
    }
    return (
      ensureData(result.data, result.error) as Array<{
        id: number;
        client_key: string;
        client_name: string;
        rccm: string | null;
        id_nat: string | null;
        impot: string | null;
        phone: string | null;
      }>
    ).map((row) => ({
      id: row.id,
      clientKey: row.client_key,
      clientName: row.client_name,
      rccm: row.rccm,
      idNat: row.id_nat,
      impot: row.impot,
      phone: row.phone,
    }));
  },

  /** Numbers printed on this client's documents. If the list cannot be read, the usual ones. */
  async companyInfoForClient(clientName: string): Promise<CompanyInfo> {
    try {
      return companyInfoFor(clientName, await this.listClientDocumentProfiles());
    } catch {
      return { ...DEFAULT_COMPANY_INFO };
    }
  },

  async saveClientDocumentProfile(draft: ClientDocumentProfileDraft): Promise<ClientDocumentProfile[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveClientDocumentProfile(draft);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("Cette option n'est pas disponible en mode demonstration.");
    }
    await ensureSuperAdminAccess("Seul le super administrateur peut changer les informations imprimees pour un client.");
    const profile = normalizeClientDocumentProfile(draft);
    const client = getSupabaseClient();
    const same = (await this.listClientDocumentProfiles()).find((entry) => entry.clientKey === clientKey(profile.clientName));
    if (same && draft.id && same.id !== draft.id) {
      throw new Error(`${profile.clientName} a deja ses informations dans la liste : modifiez-les la.`);
    }
    const payload = {
      client_key: profile.clientKey,
      client_name: profile.clientName,
      rccm: profile.rccm,
      id_nat: profile.idNat,
      impot: profile.impot,
      phone: profile.phone,
      updated_at: new Date().toISOString(),
    };
    const targetId = draft.id ?? same?.id;
    const result = targetId
      ? await client.from("client_document_profiles").update(payload).eq("id", targetId)
      : await client.from("client_document_profiles").insert(payload);
    ensureData(result.data ?? [], result.error);
    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "client_document_profiles",
      target_id: targetId ?? null,
      details: `Informations imprimees pour le client ${profile.clientName} modifiees`,
    });
    return this.listClientDocumentProfiles();
  },

  async deleteClientDocumentProfile(id: number): Promise<ClientDocumentProfile[]> {
    if (window.desktopApi) {
      return window.desktopApi.deleteClientDocumentProfile(id);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("Cette option n'est pas disponible en mode demonstration.");
    }
    await ensureSuperAdminAccess("Seul le super administrateur peut changer les informations imprimees pour un client.");
    const client = getSupabaseClient();
    const profile = (await this.listClientDocumentProfiles()).find((entry) => entry.id === id);
    const result = await client.from("client_document_profiles").delete().eq("id", id);
    ensureData(result.data ?? [], result.error);
    await insertSupabaseAuditLog(client, {
      action: "delete",
      target_table: "client_document_profiles",
      target_id: id,
      details: `Le client ${profile?.clientName ?? ""} recoit de nouveau les informations habituelles`,
    });
    return this.listClientDocumentProfiles();
  },

  /** Currency of the A4 invoice of a sale. The sale, the cash and the reports stay in francs. */
  async setSaleInvoiceCurrency(saleId: number, currency: DocumentCurrency, rate: number | null): Promise<SaleDetail | null> {
    if (window.desktopApi) {
      return window.desktopApi.setSaleInvoiceCurrency(saleId, currency, rate);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("Cette option n'est pas disponible en mode demonstration.");
    }
    if (!isDocumentCurrency(currency)) {
      throw new Error("Monnaie inconnue.");
    }
    const value = currency === "USD" ? normalizeRate(rate) : null;
    const client = getSupabaseClient();
    const detail = await this.getSaleDetail(saleId);
    if (!detail) {
      throw new Error("Vente introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    const result = await client.from("sales").update({ invoice_currency: currency, invoice_rate: value }).eq("id", saleId);
    ensureData(result.data ?? [], result.error);
    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "sales",
      target_id: saleId,
      details: value ? `Facture ${detail.reference} imprimee en dollars (${rateText(value)})` : `Facture ${detail.reference} imprimee en francs`,
    });
    return this.getSaleDetail(saleId);
  },

  async listProformas(): Promise<Proforma[]> {
    if (window.desktopApi) {
      return window.desktopApi.listProformas();
    }
    return isSupabaseEnabled() ? listSupabaseProformas() : [];
  },

  /** Creates a proforma or replaces its lines. No sale, no stock movement. */
  async saveProforma(draft: ProformaDraft): Promise<Proforma[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveProforma(draft);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("Les proformas ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    const profile = await getSupabaseSessionProfile();
    if (!profile) {
      throw new Error("Reconnectez-vous pour enregistrer une proforma.");
    }
    const existing = draft.id ? (await listSupabaseProformas()).find((entry) => entry.id === draft.id) : undefined;
    if (draft.id && !existing) {
      throw new Error("Proforma introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    const [products, services] = await Promise.all([this.listProducts(), this.listServices()]);
    const proforma = normalizeProformaDraft(
      draft,
      { products, services },
      {
        canSetPrices: canPriceAndDeleteProformas(profile.role),
        previousItems: existing?.items ?? [],
        previousCurrency: existing?.currency,
        previousRate: existing?.exchangeRate ?? null,
      }
    );
    const header = {
      client_name: proforma.clientName,
      client_phone: proforma.clientPhone || null,
      valid_until: proforma.validUntil,
      note: proforma.note || null,
      currency: proforma.currency,
      exchange_rate: proforma.exchangeRate,
    };

    let proformaId: number;
    let reference: string;
    if (existing) {
      proformaId = existing.id;
      reference = existing.reference;
      const updateResult = await client.from("proformas").update(header).eq("id", proformaId);
      ensureData(updateResult.data ?? [], updateResult.error);
    } else {
      const numberResult = await client.rpc("next_web_proforma_number");
      const number = Number(ensureData(numberResult.data, numberResult.error));
      reference = buildProformaReference(proformaReferencePrefix(new Date().getFullYear(), WEB_DEVICE_CODE), number);
      const insertResult = await client.from("proformas").insert({ ...header, reference, user_id: profile.id }).select("id").single();
      proformaId = (ensureData(insertResult.data, insertResult.error) as { id: number }).id;
    }

    // New lines first, old ones removed after: a connection cut never leaves an empty proforma.
    const itemsResult = await client.from("proforma_items").insert(
      proforma.items.map((item) => ({
        proforma_id: proformaId,
        product_id: item.productId,
        service_id: item.serviceId,
        item_name: item.itemName,
        unit: item.unit,
        pack_label: item.packLabel,
        pack_size: item.packSize,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        client_code: item.productCode || null,
      }))
    );
    if (itemsResult.error && !existing) {
      await client.from("proformas").delete().eq("id", proformaId);
    }
    ensureData(itemsResult.data ?? [], itemsResult.error);
    if (existing && existing.items.length > 0) {
      const deleteResult = await client.from("proforma_items").delete().in("id", existing.items.map((item) => item.id));
      ensureData(deleteResult.data ?? [], deleteResult.error);
    }

    await insertSupabaseAuditLog(client, {
      action: existing ? "update" : "create",
      target_table: "proformas",
      target_id: proformaId,
      details: `${existing ? "Modification" : "Creation"} de la proforma ${reference} pour ${proforma.clientName} : ${formatMoney(proformaTotal(proforma), proforma.currency)}`,
    });
    return listSupabaseProformas();
  },

  async deleteProformas(ids: number[]): Promise<Proforma[]> {
    if (window.desktopApi) {
      return window.desktopApi.deleteProformas(ids);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("Les proformas ne sont pas disponibles en mode demonstration.");
    }
    const profile = await getSupabaseSessionProfile();
    if (!canPriceAndDeleteProformas(profile?.role)) {
      throw new Error("Seul un administrateur peut supprimer une proforma.");
    }
    const client = getSupabaseClient();
    const entries = (await listSupabaseProformas()).filter((entry) => ids.includes(entry.id));
    for (const entry of entries) {
      const result = await client.from("proformas").delete().eq("id", entry.id);
      ensureData(result.data ?? [], result.error);
      await insertSupabaseAuditLog(client, {
        action: "delete",
        target_table: "proformas",
        target_id: entry.id,
        details: `Suppression de la proforma ${entry.reference} (${entry.clientName}, ${formatMoney(proformaTotal(entry), entry.currency)})`,
      });
    }
    return listSupabaseProformas();
  },

  /** Stamp for everyone, signature for the super admin only. */
  async getDocumentMarks(): Promise<DocumentMarks> {
    if (window.desktopApi) {
      return window.desktopApi.getDocumentMarks();
    }
    if (!isSupabaseEnabled()) {
      return NO_DOCUMENT_MARKS;
    }
    // The cloud only returns the signature to the super admin.
    const result = await getSupabaseClient().from("document_marks").select("kind, image");
    if (result.error) {
      throw new Error(documentMarksErrorMessage(result.error.message));
    }
    const images = new Map(((result.data ?? []) as Array<{ kind: DocumentMarkKind; image: string | null }>).map((row) => [row.kind, row.image]));
    const read = (kind: DocumentMarkKind) => {
      const image = images.get(kind);
      return isDocumentMarkImage(image) ? image : null;
    };
    return { signature: read("signature"), cachet: read("cachet") };
  },

  async saveDocumentMark(kind: DocumentMarkKind, image: string | null): Promise<DocumentMarks> {
    if (window.desktopApi) {
      return window.desktopApi.saveDocumentMark(kind, image);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("La signature et le cachet ne sont pas disponibles en mode demonstration.");
    }
    await ensureSuperAdminAccess("Seul le super administrateur peut changer la signature et le cachet.");
    assertDocumentMark(kind, image);
    const client = getSupabaseClient();
    const result = await client.from("document_marks").upsert({ kind, image }, { onConflict: "kind" });
    if (result.error) {
      throw new Error(documentMarksErrorMessage(result.error.message));
    }
    await insertSupabaseAuditLog(client, {
      action: image ? "update" : "delete",
      target_table: "document_marks",
      details: `${DOCUMENT_MARK_LABELS[kind]} des documents : image ${image ? "enregistree" : "supprimee"}`,
    });
    return this.getDocumentMarks();
  },

  async printSaleInvoice(saleId: number, signed = false): Promise<boolean> {
    if (window.desktopApi) {
      return window.desktopApi.printSaleInvoice(saleId, signed);
    }

    const detail = await this.getSaleDetail(saleId);
    if (!detail) {
      return false;
    }

    const marks = await this.getDocumentMarks();
    return printBrowserSaleDocument(
      detail,
      "invoice",
      { ...marks, signature: signed ? marks.signature : null },
      await this.companyInfoForClient(detail.clientName)
    );
  },

  async exportSalePdf(saleId: number, signed = false): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.exportSalePdf(saleId, signed);
    }

    const detail = await this.getSaleDetail(saleId);
    if (!detail) {
      return null;
    }

    const marks = await this.getDocumentMarks();
    printBrowserSaleDocument(
      detail,
      "invoice",
      { ...marks, signature: signed ? marks.signature : null },
      await this.companyInfoForClient(detail.clientName)
    );
    return "La facture s'ouvre dans une fenetre dediee. Utilisez ensuite le dialogue d'impression du navigateur pour enregistrer en PDF.";
  },

  async printSaleReceipt(saleId: number): Promise<boolean> {
    if (window.desktopApi) {
      return window.desktopApi.printSaleReceipt(saleId);
    }

    const detail = await this.getSaleDetail(saleId);
    if (!detail) {
      return false;
    }

    return printBrowserSaleDocument(detail, "receipt", NO_DOCUMENT_MARKS, await this.companyInfoForClient(detail.clientName));
  },

  async exportSaleReceiptPdf(saleId: number): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.exportSaleReceiptPdf(saleId);
    }

    const detail = await this.getSaleDetail(saleId);
    if (!detail) {
      return null;
    }

    printBrowserSaleDocument(detail, "receipt", NO_DOCUMENT_MARKS, await this.companyInfoForClient(detail.clientName));
    return "Le ticket s'ouvre dans une fenetre dediee. Utilisez ensuite le dialogue d'impression du navigateur pour enregistrer en PDF.";
  },

  async exportExpenseReportPdf(html: string, fileName: string): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.exportExpenseReportPdf(html, fileName);
    }

    return null;
  },

  async createBackup(): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.createBackup();
    }

    return null;
  },

  async restoreBackup(): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.restoreBackup();
    }

    return null;
  },

  async exportReplenishmentTemplateCsv(): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.exportReplenishmentTemplateCsv();
    }

    return "modele-approvisionnement.csv";
  },

  async exportReplenishmentHistoryCsv(): Promise<string | null> {
    const rows = [
      ["date", "product_name", "quantity", "purchase_price", "selling_price", "supplier", "amount"],
      ...((await this.getSupplyHistory())
        .filter((item) => item.movementType === "reapprovisionnement")
        .map((item) => [item.date, item.product, item.quantity, item.purchasePrice, item.sellingPrice, item.supplier, item.amount])),
    ];
    const content = rows.map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, "\"\"")}"`).join(",")).join("\n");

    if (window.desktopApi) {
      return window.desktopApi.exportReplenishmentHistoryCsv();
    }

    const fileName = "approvisionnements.csv";
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    return fileName;
  },

  async importReplenishmentCsv(): Promise<ReplenishmentImportSummary | null> {
    if (window.desktopApi) {
      return window.desktopApi.importReplenishmentCsv();
    }

    throw new Error("L'import CSV d'approvisionnement est disponible dans l'application desktop.");
  },

  async pruneActivityHistory(months: number | "all"): Promise<number> {
    if (window.desktopApi) {
      return window.desktopApi.pruneActivityHistory(months);
    }

    const clearEverything = months === "all";

    const normalizedMonths = clearEverything ? 0 : Math.max(1, Math.floor(months));
    const cutoffDate = new Date();
    cutoffDate.setMonth(cutoffDate.getMonth() - normalizedMonths);
    cutoffDate.setHours(0, 0, 0, 0);
    const cutoffIso = cutoffDate.toISOString();

    if (isSupabaseEnabled()) {
      await ensureSuperAdminAccess("Seul le super administrateur peut nettoyer l'historique.");

      const client = getSupabaseClient();
      if (clearEverything) {
        const countResult = await client.from("audit_logs").select("id", { count: "exact", head: true });
        ensureData(countResult.data, countResult.error);
        const deleteResult = await client.from("audit_logs").delete().gte("id", 0);
        ensureData(deleteResult.data, deleteResult.error);
        return countResult.count ?? 0;
      }

      const selectResult = await client.from("audit_logs").select("id").lt("created_at", cutoffIso);
      const rows = ensureData(selectResult.data, selectResult.error) as { id: number }[];

      if (rows.length === 0) {
        return 0;
      }

      const deleteResult = await client.from("audit_logs").delete().lt("created_at", cutoffIso);
      ensureData(deleteResult.data, deleteResult.error);
      return rows.length;
    }

    await ensureSuperAdminAccess("Seul le super administrateur peut nettoyer l'historique.");
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    if (clearEverything) {
      persistWebActivityHistory([]);
      return activityHistory.length;
    }

    const nextActivityHistory = activityHistory.filter((item) => {
      if (!item.timestamp) {
        return true;
      }
      return item.timestamp >= cutoffIso;
    });

    persistWebActivityHistory(nextActivityHistory);
    return activityHistory.length - nextActivityHistory.length;
  },

  async createSale(draft: SaleDraft): Promise<SaleRecord[]> {
    if (window.desktopApi) {
      return window.desktopApi.createSale(draft);
    }

    // Checked first so a wrong date never uses up an invoice number.
    const soldAt = resolveSaleDate(draft.soldOn);
    const isCreditSale = isCreditPaymentMethod(draft.paymentMethod);

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();

      if (draft.items.length === 0 && draft.serviceItems.length === 0) {
        throw new Error("Ajoutez au moins un produit ou un service a la facture.");
      }

      const mergedItems = mergeSaleLines(draft.items);
      const mergedServiceItems = mergeSaleServiceItems(draft.serviceItems);
      const productIds = [...new Set(mergedItems.map((item) => item.productId))];
      const serviceIds = mergedServiceItems.map((item) => item.serviceId);
      const [productsResult, stockResult, servicesResult] = await Promise.all([
        productIds.length > 0
          ? client.from("products").select("id, name, selling_price, unit, pack_label, pack_size, pack_price").in("id", productIds)
          : Promise.resolve({ data: [], error: null }),
        productIds.length > 0
          ? client.from("current_stock_view").select("product_id, current_stock").in("product_id", productIds)
          : Promise.resolve({ data: [], error: null }),
        serviceIds.length > 0
          ? client.from("services").select("id, name, category, unit_price, active").in("id", serviceIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const productRows = ensureData(productsResult.data, productsResult.error) as Array<{
        id: number;
        name: string;
        selling_price: number;
        unit: string;
        pack_label: string | null;
        pack_size: number | null;
        pack_price: number | null;
      }>;
      const stockRows = ensureData(stockResult.data, stockResult.error) as Array<{ product_id: number; current_stock: number }>;
      const serviceRows = ensureData(servicesResult.data, servicesResult.error) as Array<{ id: number; name: string; category: string; unit_price: number; active: boolean }>;
      const productMap = new Map(productRows.map((row) => [row.id, row]));
      const stockMap = new Map(stockRows.map((row) => [row.product_id, Number(row.current_stock)]));
      const serviceMap = new Map(serviceRows.map((row) => [row.id, row]));

      let totalAmount = 0;
      mergedItems.forEach((item) => {
        if (!productMap.get(item.productId)) {
          throw new Error("Un produit de la facture est introuvable.");
        }
      });
      // Stock is counted in units: a ream of 100 sheets takes 100 sheets.
      unitsRequestedByProduct(mergedItems, (productId) => productMap.get(productId)?.pack_size).forEach((units, productId) => {
        const availableStock = stockMap.get(productId) ?? 0;
        if (availableStock < units) {
          throw new Error(`Stock insuffisant pour ${productMap.get(productId)?.name} : demande ${units}, disponible ${availableStock}.`);
        }
      });
      const saleItemsPayload = mergedItems.map((item) => {
        const product = productMap.get(item.productId) as NonNullable<ReturnType<typeof productMap.get>>;
        const line = resolveSaleLine(
          {
            name: product.name,
            sellingPrice: Number(product.selling_price),
            packLabel: product.pack_label,
            packSize: product.pack_size === null ? null : Number(product.pack_size),
            packPrice: product.pack_price === null ? null : Number(product.pack_price),
          },
          item
        );
        totalAmount += line.lineTotal;

        return {
          product_id: item.productId,
          quantity: line.units,
          unit_price: line.unitPrice,
          line_total: line.lineTotal,
          pack_label: line.packLabel,
          pack_count: line.packCount,
          pack_size: line.packSize,
        };
      });
      const saleServiceItemsPayload = mergedServiceItems.map((item) => {
        const service = serviceMap.get(item.serviceId);

        if (!service) {
          throw new Error("Un service de la facture est introuvable.");
        }

        if (!service.active) {
          throw new Error(`Le service ${service.name} est inactif.`);
        }

        const unitPrice = Number(service.unit_price);
        const lineTotal = unitPrice * item.quantity;
        totalAmount += lineTotal;

        return {
          service_id: item.serviceId,
          quantity: item.quantity,
          unit_price: unitPrice,
          line_total: lineTotal,
        };
      });

      const saleClientName = normalizeSaleClientName(draft.clientName);
      const profile = await getSupabaseSessionProfile();
      let credit: CreditTerms | null = null;
      if (isCreditSale) {
        if (!canSellOnCredit(profile?.role)) {
          throw new Error("Seuls les administrateurs peuvent vendre a credit.");
        }
        credit = validateCreditTerms(
          { clientName: saleClientName, clientPhone: draft.clientPhone, amountPaid: draft.creditAmountPaid, dueDate: draft.dueDate },
          totalAmount,
          toLocalDay()
        );
      }

      await recordSupabaseSale(client, JSON.stringify(draft), {
        sold_at: soldAt,
        total_amount: roundMoney(totalAmount),
        payment_method: draft.paymentMethod,
        client_name: saleClientName,
        client_id: draft.clientName === undefined ? draft.clientId : null,
        client_phone: credit?.phone ?? null,
        amount_paid: credit?.amountPaid ?? null,
        due_date: credit?.dueDate ?? null,
        items: saleItemsPayload,
        services: saleServiceItemsPayload,
        details_suffix: credit
          ? ` - a credit pour ${saleClientName} : acompte ${credit.amountPaid} FC, reste ${roundMoney(totalAmount - credit.amountPaid)} FC, a payer avant le ${credit.dueDate}`
          : "",
        actor: { id: profile?.id ?? null, name: profile?.fullName ?? null, username: profile?.username ?? null, device: getWebSourceDeviceLabel() },
      });

      // The sale is saved: a cut while reading the list must not look like a failed sale.
      return this.listSales().catch(() => []);
    }

    if (draft.items.length === 0 && draft.serviceItems.length === 0) {
      throw new Error("Ajoutez au moins un produit ou un service a la facture.");
    }

    if (isCreditSale) {
      throw new Error("La vente a credit n'est pas disponible en mode demonstration.");
    }

    const products = loadJson("walikale-web-products", webSeedProducts);
    const services = loadJson("walikale-web-services", webSeedServices);
    const history = loadJson("walikale-web-history", webSeedHistory);
    const sales = loadJson("walikale-web-sales", webSeedSales);
    const saleDetails = loadJson("walikale-web-sale-details", webSeedSaleDetails);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    const clients = loadJson("walikale-web-clients", webSeedClients);
    const invoiceSeries = loadWebInvoiceSeries();
    const client =
      draft.clientName !== undefined
        ? findOrCreateWebSaleClient(clients, normalizeSaleClientName(draft.clientName))
        : clients.find((item) => item.id === draft.clientId);
    const mergedItems = mergeSaleLines(draft.items);
    const mergedServiceItems = mergeSaleServiceItems(draft.serviceItems);
    let amount = 0;
    const detailItems: SaleDetail["items"] = [];
    unitsRequestedByProduct(mergedItems, (productId) => products.find((item) => item.id === productId)?.packSize).forEach((units, productId) => {
      const product = products.find((item) => item.id === productId);
      if (product && product.quantity < units) {
        throw new Error(`Stock insuffisant pour ${product.name}.`);
      }
    });

    mergedItems.forEach((line) => {
      const product = products.find((item) => item.id === line.productId);
      if (!product) {
        throw new Error("Un produit de la facture est introuvable.");
      }

      const resolved = resolveSaleLine(product, line);
      product.quantity -= resolved.units;
      const lineTotal = resolved.lineTotal;
      amount += lineTotal;
      detailItems.push({
        lineType: "product",
        productId: product.id,
        productName: product.name,
        category: product.category,
        quantity: resolved.units,
        unitPrice: resolved.unitPrice,
        lineTotal,
        packLabel: resolved.packLabel,
        packCount: resolved.packCount,
        packSize: resolved.packSize,
      });

      history.unshift({
        id: Date.now() + line.productId,
        date: new Date(soldAt).toLocaleDateString("fr-FR"),
        product: product.name,
        quantity: line.quantity,
        supplier: client?.name || "Client comptoir",
        purchasePrice: product.purchasePrice,
        sellingPrice: product.sellingPrice,
        amount: lineTotal,
        movementType: "vente",
      });
    });

    mergedServiceItems.forEach((line) => {
      const service = services.find((item) => item.id === line.serviceId);
      if (!service) {
        throw new Error("Un service de la facture est introuvable.");
      }

      if (!service.active) {
        throw new Error(`Le service ${service.name} est inactif.`);
      }

      const lineTotal = service.unitPrice * line.quantity;
      amount += lineTotal;
      detailItems.push({
        lineType: "service",
        serviceId: service.id,
        productName: service.name,
        category: service.category,
        quantity: line.quantity,
        unitPrice: service.unitPrice,
        lineTotal,
      });
    });

    const saleId = Date.now();
    const reference = invoiceSeries.nextReference;

    sales.unshift(
      withCashSaleDefaults({
        id: saleId,
        reference,
        clientName: client?.name || "Client comptoir",
        date: new Date(soldAt).toLocaleDateString("fr-FR"),
        amount,
        paymentMethod: draft.paymentMethod,
        status: "Payee",
        itemsCount: mergedItems.length + mergedServiceItems.length,
      })
    );

    saleDetails.unshift({
      ...withCashSaleDefaults({
        id: saleId,
        reference,
        clientName: client?.name || "Client comptoir",
        date: new Date(soldAt).toLocaleDateString("fr-FR"),
        amount,
        paymentMethod: draft.paymentMethod,
        status: "Payee",
        itemsCount: detailItems.length,
      }),
      items: detailItems,
      payments: [],
    });

    persistWeb(products, history, sales, saleDetails);
    persistWebServices(services);
    persistWebInvoiceSeries(buildInvoiceSeriesInfo(invoiceSeries.year, getInvoiceSeriesIndex(invoiceSeries.seriesLabel), invoiceSeries.nextNumber + 1));
    activityHistory.unshift({
      id: Date.now() + 2,
      date: new Date().toLocaleString("fr-FR"),
      action: "Creation",
      target: `Vente #${saleId}`,
      details: `Vente ${reference} avec ${detailItems.length} ligne(s)`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return sales;
  },

  /** The sale stays in the list, its articles go back in stock and it counts in no total. */
  async cancelSale(saleId: number, reason: string): Promise<SaleDetail | null> {
    if (window.desktopApi) {
      return window.desktopApi.cancelSale(saleId, reason);
    }
    if (!isSupabaseEnabled()) {
      throw new Error("L'annulation n'est pas disponible en mode demonstration.");
    }
    const profile = await getSupabaseSessionProfile();
    const sale = await this.getSaleDetail(saleId);
    if (!sale) {
      throw new Error("Vente introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    if (sale.cancellation) {
      throw new Error("Cette vente est deja annulee.");
    }
    const text = validateSaleCancellation(profile?.role, sale.soldOn, toLocalDay(), reason);
    const result = await getSupabaseClient().rpc("cancel_web_sale", {
      p_sale_id: saleId,
      p_reason: text,
      p_actor: { id: profile?.id ?? null, name: profile?.fullName ?? "", username: profile?.username ?? "", device: getWebSourceDeviceLabel() },
    });
    if (result.error) {
      if (isNetworkErrorMessage(result.error.message)) {
        throw new Error("Internet est coupe. Rouvrez la vente quand il revient pour voir si elle est annulee.");
      }
      if (/cancel_web_sale|schema cache|could not find/i.test(result.error.message)) {
        throw new Error("Supabase n'est pas a jour : executez database/supabase-annulation-migration.sql dans Supabase > SQL Editor.");
      }
      throw new Error(result.error.message);
    }
    // Cancelled: a cut while reading it again must not look like a failure.
    return this.getSaleDetail(saleId).catch(() => null);
  },

  async listDebtPayments(): Promise<DebtPayment[]> {
    if (window.desktopApi) {
      return window.desktopApi.listDebtPayments();
    }

    if (isSupabaseEnabled()) {
      return listSupabaseDebtPayments();
    }

    return [];
  },

  /** A client pays all or part of a debt. */
  async createDebtPayment(draft: DebtPaymentDraft): Promise<DebtPayment[]> {
    if (window.desktopApi) {
      return window.desktopApi.createDebtPayment(draft);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les versements ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    const saleResult = await client.from("sales").select(SUPABASE_SALE_COLUMNS).eq("id", draft.saleId).maybeSingle();
    const sale = ensureOptionalData(saleResult.data, saleResult.error) as SupabaseSaleRow | null;
    if (!sale) {
      throw new Error("Vente introuvable.");
    }
    if (!isCreditPaymentMethod(sale.payment_method)) {
      throw new Error("Cette vente n'a pas ete faite a credit.");
    }

    if ((await listSupabaseCancellations(sale.id)).has(sale.id)) {
      throw new Error("Cette vente est annulee : il n'y a plus rien a encaisser.");
    }

    const previous = await listSupabaseDebtPayments(sale.id);
    const balanceDue = computeBalanceDue(
      Number(sale.total_amount),
      Number(sale.amount_paid ?? 0),
      previous.reduce((sum, payment) => sum + payment.amount, 0)
    );
    const amount = validateRepaymentAmount(draft.amount, balanceDue);
    const profile = await getSupabaseSessionProfile();
    const insertResult = await client
      .from("debt_payments")
      .insert({
        sale_id: sale.id,
        amount,
        paid_at: new Date().toISOString(),
        payment_method: draft.paymentMethod?.trim() || "Especes",
        note: draft.note?.trim() || null,
        user_id: profile?.id ?? null,
      })
      .select("id")
      .single();
    const inserted = ensureData(insertResult.data, insertResult.error) as { id: number };
    const remaining = roundMoney(balanceDue - amount);

    await insertSupabaseAuditLog(client, {
      action: "create",
      target_table: "debt_payments",
      target_id: inserted.id,
      details: `Versement de ${amount} FC sur la vente ${sale.reference} (${relationFirst(sale.client)?.name ?? "Client"}) : ${remaining > 0 ? `reste ${remaining} FC` : "dette soldee"}`,
    });

    return listSupabaseDebtPayments();
  },

  async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.listPurchaseOrders();
    }

    if (isSupabaseEnabled()) {
      return listSupabasePurchaseOrders();
    }

    return [];
  },

  /** Creates a draft purchase order, or replaces the lines of a draft. */
  async savePurchaseOrder(draft: PurchaseOrderDraft): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.savePurchaseOrder(draft);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    const profile = await requireSupabasePurchaseOrderAccess();
    const order = normalizePurchaseOrderDraft(draft, await this.listProducts());
    let orderId: number;
    let reference: string;
    let previousItems: PurchaseOrder["items"] = [];

    if (order.id) {
      const existing = await getSupabasePurchaseOrder(order.id);
      if (existing.status !== "brouillon") {
        throw new Error("Seul un bon en brouillon peut etre modifie. Remettez-le d'abord en brouillon.");
      }
      orderId = existing.id;
      reference = existing.reference;
      previousItems = existing.items;
      const updateResult = await client.from("purchase_orders").update({ supplier: order.supplier, note: order.note || null }).eq("id", orderId);
      ensureData(updateResult.data ?? [], updateResult.error);
      const deleteResult = await client.from("purchase_order_items").delete().eq("order_id", orderId);
      ensureData(deleteResult.data ?? [], deleteResult.error);
    } else {
      const year = new Date().getFullYear();
      const prefix = purchaseOrderReferencePrefix(year, WEB_DEVICE_CODE);
      const referencesResult = await client.from("purchase_orders").select("reference").like("reference", `${prefix}%`);
      const references = (ensureData(referencesResult.data, referencesResult.error) as Array<{ reference: string }>).map((row) => row.reference);
      reference = buildPurchaseOrderReference(year, WEB_DEVICE_CODE, nextPurchaseOrderNumber(references, prefix));
      const insertResult = await client
        .from("purchase_orders")
        .insert({ reference, supplier: order.supplier, status: "brouillon", note: order.note || null, receipts_count: 0, user_id: profile?.id ?? null })
        .select("id")
        .single();
      orderId = (ensureData(insertResult.data, insertResult.error) as { id: number }).id;
    }

    const itemsResult = await client.from("purchase_order_items").insert(
      order.items.map((item) => {
        const kept = keptQuotedPrice(previousItems, item);
        return {
        order_id: orderId,
        product_id: item.productId,
        item_name: item.itemName,
        unit: item.unit,
        pack_label: item.packLabel,
        pack_size: item.packSize,
        quantity: item.quantity,
        quantity_received: 0,
        note: item.note || null,
        quoted_price: kept.quotedPrice,
        quoted_lot_price: kept.quotedLotPrice,
        quoted_lot_size: kept.quotedLotSize,
        };
      })
    );
    ensureData(itemsResult.data ?? [], itemsResult.error);

    await insertSupabaseAuditLog(client, {
      action: order.id ? "update" : "create",
      target_table: "purchase_orders",
      target_id: orderId,
      details: `${order.id ? "Modification" : "Creation"} du bon de commande ${reference} pour ${order.supplier} (${order.items.length} article(s))`,
    });

    return listSupabasePurchaseOrders();
  },

  async setPurchaseOrderStatus(orderId: number, status: PurchaseOrderStatus): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.setPurchaseOrderStatus(orderId, status);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(orderId);
    if (!canChangePurchaseOrderStatus(order.status, status, order.receiptsCount > 0)) {
      throw new Error(
        `Impossible de passer le bon ${order.reference} de "${PURCHASE_ORDER_STATUS_LABELS[order.status]}" a "${PURCHASE_ORDER_STATUS_LABELS[status] ?? status}".`
      );
    }
    const now = new Date().toISOString();
    const changes: Record<string, unknown> = { status };
    if (status === "envoyee") changes.sent_at = now;
    if (status === "brouillon") changes.sent_at = null;
    if (status === "recue") changes.received_at = now;
    const result = await client.from("purchase_orders").update(changes).eq("id", orderId);
    ensureData(result.data ?? [], result.error);

    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "purchase_orders",
      target_id: orderId,
      details: `Bon de commande ${order.reference} (${order.supplier}) : ${PURCHASE_ORDER_STATUS_LABELS[status].toLowerCase()}`,
    });

    return listSupabasePurchaseOrders();
  },

  /** Only drafts and cancelled orders can be deleted: sent orders stay as a record. */
  async deletePurchaseOrder(orderId: number): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.deletePurchaseOrder(orderId);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(orderId);
    if (order.status !== "brouillon" && order.status !== "annulee") {
      throw new Error("Seuls les bons en brouillon ou annules peuvent etre supprimes.");
    }
    const itemsResult = await client.from("purchase_order_items").delete().eq("order_id", orderId);
    ensureData(itemsResult.data ?? [], itemsResult.error);
    const orderResult = await client.from("purchase_orders").delete().eq("id", orderId);
    ensureData(orderResult.data ?? [], orderResult.error);
    // The order is gone (its document lines with it): a leftover file is only lost space.
    await removeOrderFiles(client, order.files.map((file) => file.storagePath)).catch((error) => console.error("Order files not removed", error));

    await insertSupabaseAuditLog(client, {
      action: "delete",
      target_table: "purchase_orders",
      target_id: orderId,
      details: `Suppression du bon de commande ${order.reference} (${order.supplier})`,
    });

    return listSupabasePurchaseOrders();
  },

  /** Goods arrived: each line received becomes a replenishment (stock lot named after the order). */
  async receivePurchaseOrder(draft: PurchaseOrderReceiptDraft): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.receivePurchaseOrder(draft);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    const profile = await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(draft.orderId);
    const lines = validatePurchaseOrderReceipt(order, draft);
    const cycleId = await getCurrentSupabaseInventoryCycleId();
    const receiptIndex = order.receiptsCount + 1;
    const lotNumber = receiptLotNumber(order.reference, receiptIndex);
    const now = new Date().toISOString();

    for (const line of lines) {
      const productResult = await client.from("products").select("id, purchase_price, supplier").eq("id", line.item.productId).maybeSingle();
      const product = ensureOptionalData(productResult.data, productResult.error) as { id: number; purchase_price: number; supplier: string } | null;
      if (!product) {
        throw new Error(`${line.item.itemName} n'existe plus dans la liste des produits.`);
      }
      // Only the super admin sets costs; the price typed is for one ordered unit (one pack when ordered by the pack).
      let unitPrice = Number(product.purchase_price);
      if (profile?.role === "Super admin" && line.purchasePrice !== undefined) {
        unitPrice = roundMoney(line.purchasePrice / (line.item.packSize && line.item.packSize > 1 ? line.item.packSize : 1));
        if (unitPrice !== Number(product.purchase_price)) {
          const priceResult = await client.from("products").update({ purchase_price: unitPrice, updated_at: now }).eq("id", product.id);
          ensureData(priceResult.data ?? [], priceResult.error);
        }
      }

      const replenishmentResult = await client
        .from("replenishments")
        .insert({
          product_id: product.id,
          quantity: line.units,
          purchase_price: unitPrice,
          supplier: order.supplier || product.supplier,
          lot_number: lotNumber,
          cycle_id: cycleId,
          user_id: profile?.id ?? null,
          note: "Reapprovisionnement",
        })
        .select("id")
        .single();
      const replenishment = ensureData(replenishmentResult.data, replenishmentResult.error) as { id: number };

      const movementResult = await client.from("stock_movements").insert({
        product_id: product.id,
        movement_type: "reapprovisionnement",
        quantity: line.units,
        source_table: "replenishments",
        source_id: replenishment.id,
        cycle_id: cycleId,
        user_id: profile?.id ?? null,
      });
      ensureData(movementResult.data ?? [], movementResult.error);

      const itemResult = await client
        .from("purchase_order_items")
        .update({ quantity_received: roundQuantity(line.item.quantityReceived + line.quantity) })
        .eq("id", line.item.id);
      ensureData(itemResult.data ?? [], itemResult.error);
    }

    const receivedNow = new Map(lines.map((line) => [line.item.id, line.quantity]));
    const status = statusAfterReceipt(
      order.items.map((item) => ({ quantity: item.quantity, quantityReceived: item.quantityReceived + (receivedNow.get(item.id) ?? 0) }))
    );
    const orderResult = await client
      .from("purchase_orders")
      .update({ status, receipts_count: receiptIndex, received_at: now })
      .eq("id", order.id);
    ensureData(orderResult.data ?? [], orderResult.error);

    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "purchase_orders",
      target_id: order.id,
      details:
        `Reception ${lotNumber} du bon ${order.reference} (${order.supplier}) : ` +
        lines.map((line) => `${line.item.itemName} ${formatOrderQuantity(line.item, line.quantity)}`).join(", ") +
        (status === "recue" ? " - commande complete" : " - reste a recevoir"),
    });

    return listSupabasePurchaseOrders();
  },

  /** Prices sent back by the supplier: a record on the order. Costs and stock only change at the reception. */
  async savePurchaseOrderQuote(draft: PurchaseOrderQuoteDraft): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.savePurchaseOrderQuote(draft);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(draft.orderId);
    const quote = validatePurchaseOrderQuote(order, draft);

    for (const { item, ...line } of quote.prices) {
      if (line.quotedPrice === item.quotedPrice && line.quotedLotPrice === item.quotedLotPrice && line.quotedLotSize === item.quotedLotSize) continue;
      const itemResult = await client
        .from("purchase_order_items")
        .update({ quoted_price: line.quotedPrice, quoted_lot_price: line.quotedLotPrice, quoted_lot_size: line.quotedLotSize })
        .eq("id", item.id);
      ensureData(itemResult.data ?? [], itemResult.error);
    }
    const orderResult = await client
      .from("purchase_orders")
      .update({ quoted_at: quote.quotedAt, quote_note: quote.note || null })
      .eq("id", order.id);
    ensureData(orderResult.data ?? [], orderResult.error);

    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "purchase_orders",
      target_id: order.id,
      details:
        quote.pricedCount > 0
          ? `Prix du bon ${order.reference} (${order.supplier}) : ${quote.pricedCount}/${order.items.length} article(s), total ${formatPrice(quote.total)}`
          : `Prix retires du bon ${order.reference} (${order.supplier})`,
    });

    return listSupabasePurchaseOrders();
  },

  /** Joins a document (photo or PDF) to an order. On a PC it is kept locally, then sent at the next sync. */
  async addPurchaseOrderFile(draft: PurchaseOrderFileDraft): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.addPurchaseOrderFile(draft);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    const profile = await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(draft.orderId);
    assertOrderAcceptsQuote(order);
    const fileName = validateOrderFile(draft);
    const storagePath = buildOrderFileStoragePath(crypto.randomUUID(), draft.mimeType);

    await uploadOrderFile(client, storagePath, draft.mimeType, draft.bytes);
    const insertResult = await client.from("purchase_order_files").insert({
      order_id: order.id,
      file_name: fileName,
      mime_type: draft.mimeType,
      size_bytes: draft.bytes.byteLength,
      storage_path: storagePath,
      user_id: profile?.id ?? null,
    });
    if (insertResult.error) {
      await removeOrderFiles(client, [storagePath]).catch(() => undefined);
    }
    ensureData(insertResult.data ?? [], insertResult.error);

    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "purchase_orders",
      target_id: order.id,
      details: `Document "${fileName}" ajoute au bon ${order.reference} (${order.supplier})`,
    });

    return listSupabasePurchaseOrders();
  },

  async deletePurchaseOrderFile(orderId: number, file: PurchaseOrderFile): Promise<PurchaseOrder[]> {
    if (window.desktopApi) {
      return window.desktopApi.deletePurchaseOrderFile(file.id);
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Les commandes ne sont pas disponibles en mode demonstration.");
    }

    const client = getSupabaseClient();
    await requireSupabasePurchaseOrderAccess();
    const order = await getSupabasePurchaseOrder(orderId);
    assertOrderAcceptsQuote(order);
    const deleteResult = await client.from("purchase_order_files").delete().eq("id", file.id).eq("order_id", order.id);
    ensureData(deleteResult.data ?? [], deleteResult.error);
    await removeOrderFiles(client, [file.storagePath]).catch((error) => console.error("Order file not removed", error));

    await insertSupabaseAuditLog(client, {
      action: "update",
      target_table: "purchase_orders",
      target_id: order.id,
      details: `Document "${file.fileName}" supprime du bon ${order.reference} (${order.supplier})`,
    });

    return listSupabasePurchaseOrders();
  },

  /** Opens a document: with the PC's own viewer, or in a new tab on the web. */
  async openPurchaseOrderFile(file: PurchaseOrderFile): Promise<void> {
    if (window.desktopApi) {
      if (await window.desktopApi.openPurchaseOrderFile(file.storagePath)) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        throw new Error("Ce document a ete ajoute sur un autre poste. Connectez-vous a Internet pour l'ouvrir une premiere fois.");
      }
      const blob = await downloadOrderFile(await ensureDesktopSupabaseSession(), file.storagePath);
      await window.desktopApi.storePurchaseOrderFile(file.storagePath, new Uint8Array(await blob.arrayBuffer()));
      await window.desktopApi.openPurchaseOrderFile(file.storagePath);
      return;
    }

    // Opened before the download, during the click: later, the browser would block it as a popup.
    const tab = window.open("", "_blank");
    if (!tab) {
      throw new Error("Impossible d'ouvrir le document. Autorisez les popups puis reessayez.");
    }
    try {
      tab.document.title = file.fileName;
      tab.document.body.textContent = "Chargement du document...";
      const blob = await downloadOrderFile(getSupabaseClient(), file.storagePath);
      const url = URL.createObjectURL(new Blob([blob], { type: file.mimeType }));
      tab.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    } catch (error) {
      tab.close();
      throw error;
    }
  },

  /** PDF of a purchase order in the Downloads folder (desktop only). */
  async exportPurchaseOrderPdf(html: string, fileName: string): Promise<string | null> {
    if (window.desktopApi) {
      return window.desktopApi.exportExpenseReportPdf(html, fileName);
    }

    return null;
  },

  async getSupplyHistory(): Promise<SupplyHistoryItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.getSupplyHistory();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const cycleId = await getCurrentSupabaseInventoryCycleId();
      // Every supply of the cycle: totals and lot numbers are read from this list.
      const [movementsResult, replenishmentsResult] = await Promise.all([
        fetchAllRows<SupabaseHistoryRow>((from, to) =>
          client
            .from("stock_movements")
            .select("id, movement_type, quantity, movement_date, source_table, source_id, product_id, product:products(name, supplier, selling_price, purchase_price)")
            .eq("cycle_id", cycleId)
            .eq("movement_type", "reapprovisionnement")
            .order("id", { ascending: false })
            .range(from, to)
        ),
        fetchAllRows<SupabaseReplenishmentRow>((from, to) =>
          client.from("replenishments").select("id, lot_number, transport_total").eq("cycle_id", cycleId).order("id").range(from, to)
        ),
      ]);
      const rows = ensureData(movementsResult.data, movementsResult.error) as SupabaseHistoryRow[];
      const replenishmentRows = ensureData(replenishmentsResult.data, replenishmentsResult.error) as SupabaseReplenishmentRow[];
      const replenishmentMap = new Map(replenishmentRows.map((row) => [row.id, row]));

      return rows.map((row) => {
        const replenishment =
          row.source_table === "replenishments" && row.source_id ? replenishmentMap.get(row.source_id) : null;
        const product = relationFirst(row.product);
        const purchasePrice = Number(product?.purchase_price ?? 0);

        return {
          id: row.id,
          date: formatFrenchDate(row.movement_date),
          product: product?.name ?? "Produit",
          quantity: Math.abs(row.quantity),
          supplier: product?.supplier ?? "",
          purchasePrice,
          sellingPrice: Number(product?.selling_price ?? 0),
          amount: Math.abs(row.quantity) * purchasePrice,
          lotNumber: replenishment?.lot_number ?? undefined,
          transportTotal: replenishment?.transport_total ?? undefined,
          movementType: row.movement_type,
        };
      });
    }

    return loadJson("walikale-web-history", webSeedHistory);
  },

  async getActivityHistory(): Promise<ActivityHistoryItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.getActivityHistory();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("audit_logs")
        .select("id, action, target_table, target_id, details, created_at, user_id, actor_name, actor_username, source_device, source_platform, user:users(full_name)")
        .order("created_at", { ascending: false })
        .limit(300);
      const rows = ensureData(result.data, result.error) as SupabaseAuditLogRow[];

      return rows.map((row) => ({
        id: row.id,
        date: formatFrenchDateTime(row.created_at),
        timestamp: row.created_at,
        action:
          row.action === "create" ? "Creation" : row.action === "update" ? "Mise a jour" : row.action === "delete" ? "Suppression" : row.action === "cancel" ? "Annulation" : row.action,
        target: row.target_id ? `${row.target_table} #${row.target_id}` : row.target_table,
        details: row.details ?? "",
        user: formatAuditActorLabel(row),
        offline: isOfflineAuditPlatform(row.source_platform),
      }));
    }

    return loadJson("walikale-web-activity-history", webSeedActivityHistory);
  },

  async listExpenses(): Promise<ExpenseItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.listExpenses();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await fetchAllRows((from, to) =>
        client
          .from("expenses")
          .select("id, detail, nature, amount, expense_date, approved_by, purpose, user_id, user:users(full_name)")
          .order("expense_date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      );
      const rows = ensureData(result.data, result.error) as SupabaseExpenseRow[];

      return rows.map((row) => ({
        id: row.id,
        detail: row.detail,
        nature: row.nature,
        amount: Number(row.amount),
        date: formatFrenchDateTime(row.expense_date),
        requestedBy: relationFirst(row.user)?.full_name ?? "Utilisateur non precise",
        approvedBy: row.approved_by,
        purpose: row.purpose,
      }));
    }

    return loadJson("walikale-web-expenses", webSeedExpenses);
  },

  async saveExpense(draft: ExpenseDraft): Promise<ExpenseItem[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveExpense(draft);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const currentProfile = await getSupabaseSessionProfile();

      if (!currentProfile) {
        throw new Error("Aucune session utilisateur active.");
      }

      const amount = Number(draft.amount);
      if (!draft.detail.trim() || !draft.nature.trim() || !draft.approvedBy.trim() || !draft.purpose.trim()) {
        throw new Error("Tous les champs de depense sont obligatoires.");
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Le montant de la depense doit etre superieur a zero.");
      }

      const insertResult = await client.from("expenses").insert({
        detail: draft.detail.trim(),
        nature: draft.nature.trim(),
        amount,
        expense_date: draft.date?.trim() ? new Date(draft.date).toISOString() : new Date().toISOString(),
        user_id: currentProfile.id,
        approved_by: draft.approvedBy.trim(),
        purpose: draft.purpose.trim(),
      });
      ensureData(insertResult.data ?? [], insertResult.error);

      await insertSupabaseAuditLog(client, {
        action: "create",
        target_table: "expenses",
        details: `Depense engagee ${draft.nature.trim()} - ${amount} FC - ${draft.purpose.trim()}`,
      });

      return this.listExpenses();
    }

    const expenses = loadJson("walikale-web-expenses", webSeedExpenses);
    expenses.unshift({
      id: Date.now(),
      detail: draft.detail.trim(),
      nature: draft.nature.trim(),
      amount: Number(draft.amount),
      date: formatFrenchDateTime(draft.date?.trim() ? new Date(draft.date).toISOString() : new Date().toISOString()),
      requestedBy: "Utilisateur web",
      approvedBy: draft.approvedBy.trim(),
      purpose: draft.purpose.trim(),
    });
    persistWebExpenses(expenses);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now() + 4,
      date: new Date().toLocaleString("fr-FR"),
      action: "Creation",
      target: "Depense",
      details: `Depense engagee ${draft.nature.trim()} - ${Number(draft.amount)} FC - ${draft.purpose.trim()}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return expenses;
  },

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    if (window.desktopApi) {
      return window.desktopApi.getDashboardMetrics();
    }

    if (isSupabaseEnabled()) {
      const [products, sales, cybercafeSales, expenses] = await Promise.all([
        this.listProducts(),
        this.listSales().then((rows) => rows.filter((sale) => !sale.cancellation)),
        this.listCybercafeSales(),
        this.listExpenses(),
      ]);
      const totalSalesAmount = sales.reduce((sum, item) => sum + item.amount, 0) + cybercafeSales.reduce((sum, item) => sum + item.amount, 0);
      const totalExpenses = expenses.reduce((sum, item) => sum + item.amount, 0);
      return {
        totalStock: products.reduce((sum, item) => sum + item.quantity, 0),
        totalProducts: products.length,
        dailySales: sales.length + cybercafeSales.length,
        suppliers: new Set(products.map((item) => item.supplier)).size,
        totalSalesAmount,
        totalExpenses,
        netSalesAmount: totalSalesAmount - totalExpenses,
      };
    }

    return computeMetrics(loadJson("walikale-web-products", webSeedProducts));
  },

  async listClients(): Promise<Client[]> {
    if (window.desktopApi) {
      return window.desktopApi.listClients();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("clients")
        .select("id, name, phone, address, email, created_at")
        .order("name", { ascending: true });
      const rows = ensureData(result.data, result.error) as SupabaseClientRow[];
      return rows.map(mapSupabaseClient);
    }

    return loadJson("walikale-web-clients", webSeedClients);
  },

  async saveClient(draft: ClientDraft): Promise<Client[]> {
    if (window.desktopApi) {
      return window.desktopApi.saveClient(draft);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const payload = {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        address: draft.address.trim(),
        email: draft.email.trim(),
      };

      if (draft.id) {
        await ensureSuperAdminAccess("Seul le super administrateur peut modifier un client.");
        const updateResult = await client.from("clients").update(payload).eq("id", draft.id);
        ensureData(updateResult.data ?? [], updateResult.error);

        await insertSupabaseAuditLog(client, {
          action: "update",
          target_table: "clients",
          target_id: draft.id,
          details: `Mise a jour client ${payload.name}`,
        });
      } else {
        const insertResult = await client.from("clients").insert(payload);
        ensureData(insertResult.data ?? [], insertResult.error);

        await insertSupabaseAuditLog(client, {
          action: "create",
          target_table: "clients",
          details: `Creation client ${payload.name}`,
        });
      }

      return this.listClients();
    }

    const clients = loadJson("walikale-web-clients", webSeedClients);
    const payload = {
      name: draft.name.trim(),
      phone: draft.phone.trim(),
      address: draft.address.trim(),
      email: draft.email.trim(),
    };

    if (draft.id) {
      await ensureSuperAdminAccess("Seul le super administrateur peut modifier un client.");
      const existing = clients.find((item) => item.id === draft.id);
      if (existing) {
        existing.name = payload.name;
        existing.phone = payload.phone;
        existing.address = payload.address;
        existing.email = payload.email;
      }
    } else {
      clients.unshift({
        id: Date.now(),
        name: payload.name,
        phone: payload.phone,
        address: payload.address,
        email: payload.email,
        createdAt: new Date().toISOString(),
      });
    }

    localStorage.setItem("walikale-web-clients", JSON.stringify(clients));
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: draft.id ? "Mise a jour" : "Creation",
      target: draft.id ? `Client #${draft.id}` : "Client",
      details: `${draft.id ? "Mise a jour" : "Creation"} client ${payload.name}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return clients;
  },

  async deleteClient(id: number): Promise<Client[]> {
    if (window.desktopApi) {
      return window.desktopApi.deleteClient(id);
    }

    if (isSupabaseEnabled()) {
      await ensureSuperAdminAccess("Seul le super administrateur peut supprimer un client.");
      const client = getSupabaseClient();
      await insertSupabaseAuditLog(client, {
        action: "delete",
        target_table: "clients",
        target_id: id,
        details: "Suppression client",
      });

      const deleteResult = await client.from("clients").delete().eq("id", id);
      ensureData(deleteResult.data ?? [], deleteResult.error);
      return this.listClients();
    }

    await ensureSuperAdminAccess("Seul le super administrateur peut supprimer un client.");
    const clients = loadJson("walikale-web-clients", webSeedClients).filter((item) => item.id !== id);
    localStorage.setItem("walikale-web-clients", JSON.stringify(clients));
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Suppression",
      target: `Client #${id}`,
      details: "Suppression client",
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return clients;
  },

  async listUsers(): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.listUsers();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("users")
        .select("id, auth_user_id, full_name, username, email, role, active, created_at, last_login_at")
        .order("created_at", { ascending: false });
      const rows = ensureData(result.data, result.error) as SupabaseUserRow[];
      return rows.map(mapSupabaseUser);
    }

    return loadJson("walikale-web-users", webSeedUsers);
  },

  async saveUser(draft: UserDraft): Promise<{ users: AppUser[]; notice?: string }> {
    if (window.desktopApi) {
      const previousLocalStatus = await window.desktopApi.getSyncStatus();
      let cloudAlreadyAhead = false;

      if (supabase && (typeof navigator === "undefined" || navigator.onLine)) {
        try {
          await assertSupabaseSyncSchema();
          const previousCloudLastChangeAt = await getCloudLastChangeAt();
          cloudAlreadyAhead = Boolean(
            previousCloudLastChangeAt &&
              (!previousLocalStatus.lastSyncedAt ||
                new Date(previousCloudLastChangeAt).getTime() > new Date(previousLocalStatus.lastSyncedAt).getTime())
          );
        } catch (error) {
          console.warn("saveUser desktop preflight sync check failed", error);
        }
      }

      const users = await window.desktopApi.saveUser(draft);
      const normalizedEmail = draft.email.trim().toLowerCase();
      const createdLocalUser = users.find((user) => user.email.trim().toLowerCase() === normalizedEmail) ?? null;

      if (!supabase) {
        return {
          users,
          notice: "Utilisateur ajoute localement. Le cloud n'est pas configure sur ce poste.",
        };
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return {
          users,
          notice: "Utilisateur ajoute localement. Son compte web sera prepare au retour d'Internet.",
        };
      }

      try {
        await assertSupabaseSyncSchema();
        const provisionedUser = await provisionUserIntoSupabase(draft, {
          localUserId: createdLocalUser?.id,
        });
        const linkedUsers = await window.desktopApi.linkCloudUserProfile({
          authUserId: provisionedUser.authUserId,
          fullName: provisionedUser.fullName,
          username: provisionedUser.normalizedUsername,
          email: provisionedUser.normalizedEmail,
          role: draft.role,
          password: provisionedUser.password,
        });

        if (previousLocalStatus.pendingChanges === 0) {
          const syncedAt = (await getCloudLastChangeAt()) ?? new Date().toISOString();

          if (cloudAlreadyAhead) {
            const cloudSnapshot = await getCloudSnapshot();
            await window.desktopApi.importSyncSnapshot(cloudSnapshot);
          }

          await window.desktopApi.markSyncComplete(syncedAt);
        }

        return {
          users: previousLocalStatus.pendingChanges === 0 && cloudAlreadyAhead ? await window.desktopApi.listUsers() : linkedUsers,
          notice: "Utilisateur ajoute localement et compte web prepare pour les autres postes.",
        };
      } catch (error) {
        console.warn("saveUser desktop cloud provisioning failed", error);
        return {
          users,
          notice:
            error instanceof Error
              ? `Utilisateur ajoute localement. La preparation du compte web reste a finaliser: ${error.message}`
              : "Utilisateur ajoute localement. La preparation du compte web reste a finaliser.",
        };
      }
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const provisionedUser = await provisionUserIntoSupabase(draft);

      await insertSupabaseAuditLog(client, {
        action: "create",
        target_table: "users",
        details: `Creation utilisateur ${provisionedUser.normalizedEmail}`,
      });

      return {
        users: await this.listUsers(),
        notice: "Utilisateur ajoute avec succes.",
      };
    }

    const users = loadJson("walikale-web-users", webSeedUsers);
    const normalizedEmail = draft.email.trim().toLowerCase();
    const normalizedUsername = draft.username.trim().toLowerCase();

    if (!draft.fullName.trim() || !normalizedEmail || !normalizedUsername || !draft.password.trim()) {
      throw new Error("Tous les champs utilisateur sont obligatoires.");
    }

    if (draft.password.trim().length < 6) {
      throw new Error("Le mot de passe doit contenir au moins 6 caracteres.");
    }

    if (users.some((user) => user.email.toLowerCase() === normalizedEmail)) {
      throw new Error("Cette adresse e-mail existe deja.");
    }

    if (users.some((user) => user.username.toLowerCase() === normalizedUsername)) {
      throw new Error("Ce nom d'utilisateur existe deja.");
    }

    const userId = Date.now();

    users.unshift({
      id: userId,
      fullName: draft.fullName.trim(),
      username: normalizedUsername,
      email: normalizedEmail,
      role: draft.role,
      active: true,
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    });

    persistWebUsers(users);
    const storedPasswords = loadJson("walikale-web-user-passwords", webUserPasswords);
    storedPasswords[userId] = draft.password.trim();
    localStorage.setItem("walikale-web-user-passwords", JSON.stringify(storedPasswords));
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Creation",
      target: "Utilisateur",
      details: `Creation utilisateur ${normalizedEmail}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return {
      users,
      notice: "Utilisateur ajoute avec succes.",
    };
  },

  async authenticateUser(draft: LoginDraft): Promise<AppUser | null> {
    if (window.desktopApi) {
      const localUser = await window.desktopApi.authenticateUser(draft);
      if (localUser) {
        return localUser;
      }

      if (!supabase || (typeof navigator !== "undefined" && !navigator.onLine)) {
        return null;
      }

      const cloudSession = await authenticateWithSupabase(draft);
      if (!cloudSession) {
        return null;
      }

      return window.desktopApi.cacheCloudAuthenticatedUser({
        authUserId: cloudSession.authUserId,
        fullName: cloudSession.profile.fullName,
        username: cloudSession.profile.username,
        email: cloudSession.profile.email,
        role: cloudSession.profile.role,
        password: draft.password.trim(),
      });
    }

    if (isSupabaseEnabled()) {
      const cloudSession = await authenticateWithSupabase(draft);
      return cloudSession?.profile ?? null;
    }

    const identifier = draft.identifier.trim().toLowerCase();
    const password = draft.password.trim();
    const users = loadJson("walikale-web-users", webSeedUsers);
    const userPasswords = loadJson("walikale-web-user-passwords", webUserPasswords);
    const matchedUser = users.find(
      (user) => user.username.toLowerCase() === identifier || user.email.toLowerCase() === identifier
    );

    if (!matchedUser || userPasswords[matchedUser.id] !== password) {
      return null;
    }

    const updatedUser = { ...matchedUser, lastLoginAt: new Date().toISOString(), active: true };
    const nextUsers = users.map((user) => (user.id === updatedUser.id ? updatedUser : user));
    persistWebUsers(nextUsers);
    window.sessionStorage.setItem(webSessionStorageKey, String(updatedUser.id));
    return updatedUser;
  },

  async restoreUserSession(userId: number): Promise<AppUser | null> {
    if (window.desktopApi) {
      return window.desktopApi.restoreUserSession(userId);
    }

    if (isSupabaseEnabled()) {
      return getSupabaseSessionProfile();
    }

    const users = loadJson("walikale-web-users", webSeedUsers);
    const matchedUser = users.find((user) => user.id === userId) ?? null;

    if (matchedUser) {
      window.sessionStorage.setItem(webSessionStorageKey, String(matchedUser.id));
    }

    return matchedUser;
  },

  /** `thisDeviceOnly` keeps the same account connected on its other devices. */
  async logoutUser(options: { thisDeviceOnly?: boolean } = {}): Promise<void> {
    if (window.desktopApi) {
      await window.desktopApi.logoutUser();
      return;
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client.auth.signOut({ scope: options.thisDeviceOnly ? "local" : "global" });

      if (result.error) {
        throw new Error(result.error.message || "Deconnexion impossible.");
      }

      return;
    }

    window.sessionStorage.removeItem(webSessionStorageKey);
  },

  async requestPasswordReset(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      throw new Error("Saisissez l'adresse e-mail de votre compte.");
    }

    if (!isSupabaseEnabled()) {
      throw new Error("La recuperation par e-mail exige une connexion Internet. Contactez le super-admin pour reinitialiser votre acces local.");
    }

    const configuredRedirectUrl = import.meta.env.VITE_PASSWORD_RESET_REDIRECT_URL?.trim();
    const webRedirectUrl = typeof window !== "undefined" && /^https?:/i.test(window.location.origin)
      ? `${window.location.origin}/?recover-password=1`
      : "https://papeterieww.netlify.app/?recover-password=1";
    const result = await getSupabaseClient().auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: configuredRedirectUrl || webRedirectUrl,
    });

    if (result.error) {
      throw new Error(result.error.message || "Impossible d'envoyer le lien de reinitialisation.");
    }
  },

  async completePasswordRecovery(newPassword: string): Promise<void> {
    const password = newPassword.trim();
    if (password.length < 6) {
      throw new Error("Le nouveau mot de passe doit contenir au moins 6 caracteres.");
    }

    if (!isSupabaseEnabled()) {
      throw new Error("Cette reinitialisation doit etre finalisee en ligne.");
    }

    const result = await getSupabaseClient().auth.updateUser({ password });
    if (result.error) {
      throw new Error(result.error.message || "Le lien de reinitialisation est invalide ou expire.");
    }
  },

  async changeUserPassword(draft: PasswordChangeDraft): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.changeUserPassword(draft);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const currentProfile = await getSupabaseSessionProfile();

      if (!currentProfile) {
        throw new Error("Aucune session utilisateur active.");
      }

      if (draft.newPassword.trim().length < 6) {
        throw new Error("Le nouveau mot de passe doit contenir au moins 6 caracteres.");
      }

      if (draft.userId === currentProfile.id) {
        const result = await client.auth.updateUser({ password: draft.newPassword.trim() });

        if (result.error) {
          throw new Error(result.error.message || "Impossible de modifier le mot de passe.");
        }

        return this.listUsers();
      }

      const users = await this.listUsers();
      const targetUser = users.find((user) => user.id === draft.userId);

      if (!targetUser?.email) {
        throw new Error("Cet utilisateur n'a pas d'adresse e-mail valide pour la recuperation.");
      }

      const resetResult = await client.auth.resetPasswordForEmail(targetUser.email, {
        redirectTo: window.location.origin,
      });

      if (resetResult.error) {
        throw new Error(resetResult.error.message || "Impossible d'envoyer l'e-mail de reinitialisation.");
      }

      return users;
    }

    const users = loadJson("walikale-web-users", webSeedUsers);
    const userPasswords = loadJson("walikale-web-user-passwords", webUserPasswords);
    const targetUser = users.find((user) => user.id === draft.userId);

    if (!targetUser) {
      throw new Error("Utilisateur introuvable.");
    }

    if (draft.newPassword.trim().length < 6) {
      throw new Error("Le nouveau mot de passe doit contenir au moins 6 caracteres.");
    }

    userPasswords[draft.userId] = draft.newPassword.trim();
    localStorage.setItem("walikale-web-user-passwords", JSON.stringify(userPasswords));
    return users;
  },

  async setUserActive(userId: number, active: boolean): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.setUserActive(userId, active);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client.from("users").update({ active }).eq("id", userId);

      if (result.error) {
        throw new Error(result.error.message || "Impossible de mettre a jour l'etat du compte.");
      }

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "users",
        target_id: userId,
        details: active ? "Reactivation du compte utilisateur" : "Desactivation du compte utilisateur",
      });

      return this.listUsers();
    }

    const users = loadJson("walikale-web-users", webSeedUsers).map((user) =>
      user.id === userId ? { ...user, active, lastLoginAt: active ? new Date().toISOString() : user.lastLoginAt } : user
    );
    persistWebUsers(users);
    return users;
  },

  async updateUserRole(userId: number, role: UserRole): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.updateUserRole(userId, role);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client.from("users").update({ role }).eq("id", userId);

      if (result.error) {
        throw new Error(result.error.message || "Impossible de mettre a jour le role.");
      }

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "users",
        target_id: userId,
        details: `Changement de role vers ${role}`,
      });

      return this.listUsers();
    }

    const users = loadJson("walikale-web-users", webSeedUsers).map((user) =>
      user.id === userId ? { ...user, role } : user
    );

    persistWebUsers(users);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Mise a jour",
      target: `Utilisateur #${userId}`,
      details: `Changement de role vers ${role}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return users;
  },

  async refreshUserAccess(userId: number): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.refreshUserAccess(userId);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client.from("users").update({ active: true }).eq("id", userId);

      if (result.error) {
        throw new Error(result.error.message || "Impossible de reactiver l'acces utilisateur.");
      }

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "users",
        target_id: userId,
        details: "Reinitialisation d'acces utilisateur",
      });

      return this.listUsers();
    }

    const users = loadJson("walikale-web-users", webSeedUsers).map((user) =>
      user.id === userId ? { ...user, active: true, lastLoginAt: new Date().toISOString() } : user
    );

    persistWebUsers(users);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Mise a jour",
      target: `Utilisateur #${userId}`,
      details: "Reinitialisation d'acces utilisateur",
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return users;
  },

  async deleteUser(userId: number): Promise<AppUser[]> {
    if (window.desktopApi) {
      return window.desktopApi.deleteUser(userId);
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client.from("users").delete().eq("id", userId);

      if (result.error) {
        throw new Error(result.error.message || "Impossible de supprimer le profil utilisateur.");
      }

      await insertSupabaseAuditLog(client, {
        action: "delete",
        target_table: "users",
        target_id: userId,
        details: "Suppression utilisateur",
      });

      return this.listUsers();
    }

    const users = loadJson("walikale-web-users", webSeedUsers).filter((user) => user.id !== userId);
    persistWebUsers(users);
    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Suppression",
      target: `Utilisateur #${userId}`,
      details: "Suppression utilisateur",
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return users;
  },

  async getInvoiceSeriesInfo(): Promise<InvoiceSeriesInfo> {
    if (window.desktopApi) {
      return window.desktopApi.getInvoiceSeriesInfo();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const currentYear = getCurrentInvoiceYear();
      const sequenceResult = await client
        .from("invoice_sequences")
        .select("current_year, series_index, next_number")
        .eq("id", 1)
        .maybeSingle();
      let sequence = ensureOptionalData(sequenceResult.data, sequenceResult.error) as SupabaseInvoiceSequenceRow | null;

      if (!sequence) {
        const insertResult = await client
          .from("invoice_sequences")
          .insert({
            id: 1,
            current_year: currentYear,
            series_index: 0,
            next_number: 1,
          })
          .select("current_year, series_index, next_number")
          .single();
        sequence = ensureData(insertResult.data, insertResult.error) as SupabaseInvoiceSequenceRow;
      } else if (sequence.current_year !== currentYear) {
        const resetResult = await client
          .from("invoice_sequences")
          .update({
            current_year: currentYear,
            series_index: 0,
            next_number: 1,
          })
          .eq("id", 1)
          .select("current_year, series_index, next_number")
          .single();
        sequence = ensureData(resetResult.data, resetResult.error) as SupabaseInvoiceSequenceRow;
      }

      return buildInvoiceSeriesInfo(sequence.current_year, sequence.series_index, sequence.next_number);
    }

    return loadWebInvoiceSeries();
  },

  async setDeviceCode(code: string): Promise<InvoiceSeriesInfo> {
    if (!window.desktopApi) {
      throw new Error("Le code poste se definit uniquement dans l'application desktop. La version web utilise toujours W.");
    }

    return window.desktopApi.setDeviceCode(code);
  },

  async advanceInvoiceSeries(): Promise<InvoiceSeriesInfo> {
    if (window.desktopApi) {
      return window.desktopApi.advanceInvoiceSeries();
    }

    await ensureSuperAdminAccessForInventoryCycle();

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const current = await this.getInvoiceSeriesInfo();
      const nextSeriesIndex = getInvoiceSeriesIndex(current.seriesLabel) + 1;
      const updateResult = await client
        .from("invoice_sequences")
        .update({
          current_year: current.year,
          series_index: nextSeriesIndex,
          next_number: 1,
        })
        .eq("id", 1);
      ensureData(updateResult.data ?? [], updateResult.error);

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "invoice_sequences",
        target_id: 1,
        details: `Nouvelle serie de facturation S${getInvoiceSeriesLabel(nextSeriesIndex)}${current.yearCode}`,
      });

      return buildInvoiceSeriesInfo(current.year, nextSeriesIndex, 1);
    }

    const current = loadWebInvoiceSeries();
    const nextSeriesIndex = getInvoiceSeriesIndex(current.seriesLabel) + 1;
    const nextInfo = buildInvoiceSeriesInfo(current.year, nextSeriesIndex, 1);
    persistWebInvoiceSeries(nextInfo);

    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Mise a jour",
      target: "Facturation",
      details: `Nouvelle serie de facturation S${nextInfo.seriesLabel}${nextInfo.yearCode}`,
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
    return nextInfo;
  },

  async resetInventoryCycle(): Promise<void> {
    if (window.desktopApi) {
      await window.desktopApi.resetInventoryCycle();
      return;
    }

    await ensureSuperAdminAccessForInventoryCycle();

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      // A new cycle deletes the sales: never lose what clients still owe.
      const openDebts = (await this.listSales()).filter((sale) => sale.balanceDue > 0);
      if (openDebts.length > 0) {
        const total = roundMoney(openDebts.reduce((sum, sale) => sum + sale.balanceDue, 0));
        throw new Error(
          `Impossible de demarrer un nouveau cycle : ${openDebts.length} dette(s) client ne sont pas soldees (${total} FC). Encaissez-les d'abord dans l'onglet Dettes.`
        );
      }
      const currentCycle = await getCurrentSupabaseInventoryCycle();
      // Cycle number from its label ("Cycle 3"), like the PCs: ids differ between devices.
      const nextCycleId = Number(/(\d+)\s*$/.exec(currentCycle.label ?? "")?.[1] ?? currentCycle.id) + 1;
      await deleteSupabaseRows("sale_items");
      await deleteSupabaseRows("sale_service_items");
      await deleteSupabaseRows("stock_movements");
      await deleteSupabaseRows("sales");
      await deleteSupabaseRows("replenishments");
      await deleteSupabaseRows("initial_stocks");
      const result = await client.from("inventory_cycles").insert({
        label: `Cycle ${nextCycleId}`,
      });
      ensureData(result.data ?? [], result.error);

      await insertSupabaseAuditLog(client, {
        action: "update",
        target_table: "inventory_cycles",
        target_id: nextCycleId,
        details: "Reinitialisation du cycle de stock apres inventaire",
      });
      return;
    }

    const products = loadJson("walikale-web-products", webSeedProducts).map((product) => ({
      ...product,
      quantity: 0,
      updatedAt: new Date().toISOString(),
    }));
    persistWeb(products, [], [], []);

    const activityHistory = loadJson("walikale-web-activity-history", webSeedActivityHistory);
    activityHistory.unshift({
      id: Date.now(),
      date: new Date().toLocaleString("fr-FR"),
      action: "Mise a jour",
      target: "Inventaire",
      details: "Reinitialisation du cycle de stock apres inventaire",
      user: "Utilisateur web",
    });
    persistWebActivityHistory(activityHistory);
  },

  async getCurrentStock(): Promise<StockRow[]> {
    if (window.desktopApi) {
      return window.desktopApi.getCurrentStock();
    }

    if (isSupabaseEnabled()) {
      const client = getSupabaseClient();
      const result = await client
        .from("current_stock_view")
        .select("product_id, product_name, quantity_in, quantity_out, current_stock, alert_threshold")
        .order("product_name", { ascending: true });
      const rows = ensureData(result.data, result.error) as SupabaseStockRow[];
      return rows.map((row) => ({
        productId: row.product_id,
        productName: row.product_name,
        quantityIn: Number(row.quantity_in),
        quantityOut: Number(row.quantity_out),
        currentStock: Number(row.current_stock),
        alertThreshold: row.alert_threshold,
      }));
    }

    return computeCurrentStock(loadJson("walikale-web-products", webSeedProducts));
  },
};
