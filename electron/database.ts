import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { net, safeStorage } from "electron";
import { exportFullBackup, restoreFullBackup, type FullBackup } from "./full-backup";
import {
  applyRemoteChanges,
  collectLocalChanges,
  countLocalChanges,
  getRowSyncDeviceState,
  installRowSyncSupport,
  markChangesPushed,
  withRemoteChangesApplied,
} from "./row-sync";
import type {
  RowSyncApplyResult,
  RowSyncLocalChanges,
  RowSyncPulledChanges,
  RowSyncPushedRow,
} from "../src/lib/row-sync-schema";
import {
  checkCorrectedStock,
  describeInitialStockCorrection,
  normalizeProductDetails,
  validateInitialStockCorrection,
} from "../src/lib/initial-stock";
import { normalizeSaleClientName, resolveSaleDate, toLocalDay } from "../src/lib/sale-client";
import {
  canSellOnCredit,
  computeBalanceDue,
  isCreditPaymentMethod,
  roundMoney,
  validateCreditTerms,
  validateRepaymentAmount,
  type CreditTerms,
} from "../src/lib/credit";
import { validateSaleCancellation } from "../src/lib/sale-cancel";
import { mergeSaleLines, normalizePackSettings, resolveSaleLine, summarizeSaleLines, unitsRequestedByProduct } from "../src/lib/packaging";
import { assertDocumentMark, isDocumentMarkImage } from "../src/lib/document-marks";
import { companyInfoFor, normalizeClientDocumentProfile } from "../src/lib/company";
import { formatMoney, isDocumentCurrency, normalizeRate, rateText } from "../src/lib/currency";
import {
  buildProformaReference,
  canPriceAndDeleteProformas,
  normalizeProformaDraft,
  proformaReferencePrefix,
  proformaTotal,
} from "../src/lib/proformas";
import { displayAuditPlatform, isOfflineAuditPlatform, OFFLINE_DESKTOP_PLATFORM } from "../src/lib/audit-source";
import {
  assertOrderAcceptsQuote,
  buildOrderFileStoragePath,
  buildPurchaseOrderReference,
  canManagePurchaseOrders,
  quoteTotalText,
  isOrderFileStoragePath,
  keptQuotedPrice,
  validateOrderFile,
  validatePurchaseOrderQuote,
  canChangePurchaseOrderStatus,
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
} from "../src/lib/purchase-orders";
import type {
  ActivityHistoryItem,
  AppUser,
  DebtPayment,
  DebtPaymentDraft,
  ClientDocumentProfile,
  ClientDocumentProfileDraft,
  CompanyInfo,
  DocumentCurrency,
  DocumentMarkKind,
  DocumentMarks,
  Proforma,
  ProformaDraft,
  ProformaItem,
  PurchaseOrder,
  PurchaseOrderDraft,
  PurchaseOrderFileDraft,
  PurchaseOrderFileTransfer,
  PurchaseOrderQuoteDraft,
  PurchaseOrderReceiptDraft,
  PurchaseOrderStatus,
  Client,
  ClientDraft,
  CybercafeSale,
  CybercafeSaleDraft,
  CybercafeTariff,
  CybercafeTariffDraft,
  MikhmonImportSummary,
  MikhmonSale,
  CloudDesktopSessionDraft,
  DesktopSyncCredentials,
  DashboardMetrics,
  ExpenseDraft,
  ExpenseItem,
  InitialStockCorrectionDraft,
  InitialStockItem,
  InvoiceSeriesInfo,
  LoginDraft,
  PasswordChangeDraft,
  Product,
  ProductDetailsDraft,
  ProductDraft,
  Service,
  ServiceDraft,
  SaleDetail,
  SaleDetailItem,
  SaleItemDraft,
  SaleServiceItemDraft,
  SaleDraft,
  SaleRecord,
  SyncConflictBucket,
  SyncPendingOverview,
  SyncSnapshot,
  SyncStatus,
  StockRow,
  SupplyHistoryItem,
  UserDraft,
  UserRole,
} from "../src/types";

type ProductRow = {
  id: number;
  code: string;
  name: string;
  category: string;
  purchase_price: number;
  selling_price: number;
  quantity: number;
  unit: string;
  alert_threshold: number;
  supplier: string;
  updated_at: string;
  pack_label: string | null;
  pack_size: number | null;
  pack_price: number | null;
};

type ServiceRow = {
  id: number;
  name: string;
  category: string;
  unit_price: number;
  description: string;
  active: number;
  created_at: string;
  updated_at: string;
};

type CybercafeTariffRow = {
  id: number;
  name: string;
  unit_price: number;
  active: number;
  created_at: string;
  updated_at: string;
};

type CybercafeSaleRow = {
  id: number;
  tariff_id: number;
  tariff_name: string;
  unit_price: number;
  quantity: number;
  total_amount: number;
  sold_at: string;
  payment_method: string;
  note: string | null;
  user_name: string | null;
};

type MikhmonSaleRow = {
  id: number;
  sold_at: string;
  username: string;
  profile: string;
  comment: string;
  amount: number;
};

type SupplyHistoryRow = {
  id: number;
  date: string;
  product: string;
  quantity: number;
  supplier: string;
  purchase_price: number;
  selling_price: number;
  amount: number;
  lot_number: string | null;
  transport_total: number | null;
  movement_type: "stock_initial" | "reapprovisionnement" | "vente";
};

type ClientRow = {
  id: number;
  name: string;
  phone: string;
  address: string;
  email: string;
  created_at: string;
};

type ExpenseRow = {
  id: number;
  detail: string;
  nature: string;
  amount: number;
  expense_date: string;
  user_id: number | null;
  approved_by: string;
  purpose: string;
  user_name: string | null;
};

type UserRow = {
  id: number;
  auth_user_id?: string | null;
  full_name: string;
  username: string;
  email: string | null;
  password_hash?: string | null;
  auth_sync_password?: string | null;
  role: string;
  active: number;
  created_at: string;
  last_login_at: string | null;
};

type AuditLogRow = {
  id: number;
  action: string;
  target_table: string;
  target_id: number | null;
  details: string | null;
  created_at: string;
  user_name: string | null;
  actor_name: string | null;
  actor_username: string | null;
  source_device: string | null;
  source_platform: string | null;
};

type StockCurrentRow = {
  product_id: number;
  product_name: string;
  quantity_in: number;
  quantity_out: number;
  current_stock: number;
  alert_threshold: number;
};

type SaleRow = {
  id: number;
  reference: string;
  client_name: string | null;
  sold_at: string;
  total_amount: number;
  payment_method: string;
  items_count: number;
  amount_paid: number | null;
  due_date: string | null;
  client_phone: string | null;
  repaid: number;
  cancel_reason?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
};

type PurchaseOrderRow = {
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
  quote_usd_rate: number | null;
  user_name: string | null;
};

type PurchaseOrderFileRow = {
  id: number;
  order_id: number;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  added_at: string;
  user_name: string | null;
  pending_upload: number;
};

type PurchaseOrderItemRow = {
  id: number;
  order_id: number;
  product_id: number | null;
  product_code: string | null;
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
};

type DebtPaymentRow = {
  id: number;
  sale_id: number;
  reference: string;
  client_name: string | null;
  amount: number;
  paid_at: string;
  payment_method: string;
  note: string | null;
  user_name: string | null;
};

// Credit columns read with every sale: what was paid at the sale, the due day, the client's phone, later repayments.
const SALE_CREDIT_COLUMNS_SQL = `
          s.amount_paid,
          s.due_date,
          c.phone AS client_phone,
          COALESCE((SELECT SUM(dp.amount) FROM debt_payments dp WHERE dp.sale_id = s.id), 0) AS repaid,
          (SELECT sc.reason FROM sale_cancellations sc WHERE sc.sale_id = s.id ORDER BY sc.cancelled_at, sc.id LIMIT 1) AS cancel_reason,
          (SELECT sc.cancelled_at FROM sale_cancellations sc WHERE sc.sale_id = s.id ORDER BY sc.cancelled_at, sc.id LIMIT 1) AS cancelled_at,
          (SELECT sc.cancelled_by FROM sale_cancellations sc WHERE sc.sale_id = s.id ORDER BY sc.cancelled_at, sc.id LIMIT 1) AS cancelled_by`;

type SaleItemRow = {
  line_type: "product" | "service";
  product_id: number;
  service_id: number | null;
  product_name: string;
  category: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  pack_label: string | null;
  pack_count: number | null;
  pack_size: number | null;
};

type InvoiceSequenceRow = {
  current_year: number;
  series_index: number;
  next_number: number;
};

type InventoryCycleRow = {
  id: number;
  label: string;
  started_at: string;
};


// Cloud sync passwords are stored encrypted with the Windows account key (DPAPI via Electron safeStorage).
const SYNC_SECRET_PREFIX = "enc:v1:";

// Logins and logouts stay in the history but change no data, so they are never pending sync changes.
// Keep in sync with SESSION_AUDIT_DETAIL_PREFIXES in src/lib/repository.ts.
const SESSION_AUDIT_DETAIL_PREFIXES = [
  "Connexion utilisateur",
  "Deconnexion utilisateur",
  "Connexion cloud synchronisee localement",
  "Compte cloud memorise localement",
];

// Cloud rows can hold booleans (Postgres) or miss optional columns: give SQLite only values it can store.
function toSqliteParams(statement: Database.Statement, row: Record<string, unknown>) {
  const params: Record<string, unknown> = {};

  for (const [, name] of statement.source.matchAll(/@(\w+)/g)) {
    const value = row[name];
    if (value === undefined || value === null) {
      params[name] = null;
    } else if (typeof value === "boolean") {
      params[name] = value ? 1 : 0;
    } else if (typeof value === "object" && !Buffer.isBuffer(value)) {
      params[name] = value instanceof Date ? value.toISOString() : JSON.stringify(value);
    } else {
      params[name] = value;
    }
  }

  return params;
}

function isSessionAuditLog(targetTable: string, details: string) {
  return targetTable === "users" && SESSION_AUDIT_DETAIL_PREFIXES.some((prefix) => details.startsWith(prefix));
}

type Permission =
  | "manage_inventory"
  | "manage_clients"
  | "manage_sales"
  | "manage_users";

export class LocalDatabase {
  private db: Database.Database;
  private sessionUserId: number | null = null;
  // Password typed at login, kept in memory only, so sync works even if encryption is unavailable.
  private sessionSyncSecret: { userId: number; password: string } | null = null;
  // False after a sync failed for lack of Internet; true again after a sync succeeds.
  private internetReachable = true;

  /** Documents received for the purchase orders (photos, PDF), kept on this PC to be readable offline. */
  private readonly orderFilesDir: string;

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.orderFilesDir = path.join(storageDir, "commandes");
    const filePath = path.join(storageDir, "walikale-papeterie.db");
    this.db = new Database(filePath);
    this.initialize();
  }

  private initialize() {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        auth_user_id TEXT,
        full_name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        email TEXT,
        password_hash TEXT,
        auth_sync_password TEXT,
        role TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS clients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        address TEXT,
        email TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        detail TEXT NOT NULL,
        nature TEXT NOT NULL,
        amount REAL NOT NULL,
        expense_date TEXT NOT NULL,
        user_id INTEGER,
        approved_by TEXT NOT NULL,
        purpose TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL DEFAULT 'Papeterie',
        purchase_price REAL NOT NULL,
        selling_price REAL NOT NULL,
        unit TEXT NOT NULL DEFAULT 'piece',
        alert_threshold INTEGER NOT NULL DEFAULT 0,
        supplier TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL DEFAULT 'Service general',
        unit_price REAL NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cybercafe_tariffs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        unit_price REAL NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cybercafe_sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tariff_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        total_amount REAL NOT NULL,
        sold_at TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'Especes',
        note TEXT,
        user_id INTEGER,
        FOREIGN KEY (tariff_id) REFERENCES cybercafe_tariffs(id) ON DELETE RESTRICT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS mikhmon_sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sold_at TEXT NOT NULL,
        username TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT '',
        comment TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL,
        source_key TEXT NOT NULL UNIQUE,
        source_file TEXT,
        imported_at TEXT NOT NULL,
        user_id INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS initial_stocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        purchase_price REAL NOT NULL,
        stock_date TEXT NOT NULL,
        cycle_id INTEGER,
        user_id INTEGER,
        note TEXT,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS replenishments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        purchase_price REAL NOT NULL,
        supplier TEXT NOT NULL,
        lot_number TEXT,
        transport_total REAL NOT NULL DEFAULT 0,
        replenished_at TEXT NOT NULL,
        cycle_id INTEGER,
        user_id INTEGER,
        note TEXT,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference TEXT NOT NULL UNIQUE,
        client_id INTEGER,
        sold_at TEXT NOT NULL,
        total_amount REAL NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL DEFAULT 'Especes',
        cycle_id INTEGER,
        user_id INTEGER,
        FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS sale_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        line_total REAL NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sale_service_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        service_id INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        line_total REAL NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
        FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        movement_type TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        source_table TEXT NOT NULL,
        source_id INTEGER,
        movement_date TEXT NOT NULL,
        cycle_id INTEGER,
        user_id INTEGER,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        action TEXT NOT NULL,
        target_table TEXT NOT NULL,
        target_id INTEGER,
        details TEXT,
        actor_name TEXT,
        actor_username TEXT,
        source_device TEXT,
        source_platform TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS invoice_sequence_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        current_year INTEGER NOT NULL,
        series_index INTEGER NOT NULL DEFAULT 0,
        next_number INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_synced_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_cycles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL,
        started_at TEXT NOT NULL,
        user_id INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      DROP VIEW IF EXISTS current_stock_view;
      CREATE VIEW current_stock_view AS
      SELECT
        p.id AS product_id,
        p.name AS product_name,
        COALESCE(SUM(CASE WHEN sm.quantity > 0 THEN sm.quantity ELSE 0 END), 0) AS quantity_in,
        COALESCE(SUM(CASE WHEN sm.quantity < 0 THEN ABS(sm.quantity) ELSE 0 END), 0) AS quantity_out,
        COALESCE(SUM(sm.quantity), 0) AS current_stock,
        p.alert_threshold AS alert_threshold
      FROM products p
      LEFT JOIN stock_movements sm
        ON sm.product_id = p.id
       AND sm.cycle_id = COALESCE((SELECT id FROM inventory_cycles ORDER BY started_at DESC, id DESC LIMIT 1), 1)
      GROUP BY p.id, p.name, p.alert_threshold;
    `);

    this.ensureUserColumns();
    this.ensureCycleColumns();
    this.ensureReplenishmentLotColumns();
    this.ensureAuditLogColumns();
    this.ensureCreditColumns();
    this.ensureSaleCancellationsTable();
    this.ensurePackColumns();
    this.ensurePurchaseOrderTables();
    this.ensureDocumentMarksTable();
    this.ensureProformaTables();
    this.ensureClientDocumentProfilesTable();
    this.ensureInventoryCycleSeed();
    this.ensureInvoiceSequenceSettings();
    this.ensureSyncSettings();
    this.encryptLegacySyncSecrets();
    this.clearPendingSessionAuditLogs();
    installRowSyncSupport(this.db);
  }

  private clearPendingSessionAuditLogs() {
    const pending = this.db
      .prepare("SELECT id, target_table, details, created_at FROM audit_logs WHERE synced_at IS NULL AND target_table = 'users'")
      .all() as Array<{ id: number; target_table: string; details: string | null; created_at: string }>;
    const update = this.db.prepare("UPDATE audit_logs SET synced_at = ? WHERE id = ?");

    this.db.transaction(() => {
      pending
        .filter((row) => isSessionAuditLog(row.target_table, row.details ?? ""))
        .forEach((row) => update.run(row.created_at, row.id));
    })();
  }

  private encryptSyncSecret(plain: string | null | undefined): string | null {
    const value = typeof plain === "string" ? plain.trim() : "";

    if (!value) {
      return null;
    }

    if (value.startsWith(SYNC_SECRET_PREFIX)) {
      return value;
    }

    if (!safeStorage.isEncryptionAvailable()) {
      return null;
    }

    return SYNC_SECRET_PREFIX + safeStorage.encryptString(value).toString("base64");
  }

  private decryptSyncSecret(stored: string | null | undefined): string | null {
    const value = typeof stored === "string" ? stored.trim() : "";

    if (!value) {
      return null;
    }

    if (!value.startsWith(SYNC_SECRET_PREFIX)) {
      return value;
    }

    try {
      return safeStorage.decryptString(Buffer.from(value.slice(SYNC_SECRET_PREFIX.length), "base64"));
    } catch {
      return null;
    }
  }

  private encryptLegacySyncSecrets() {
    const legacyRows = this.db
      .prepare("SELECT id, auth_sync_password FROM users WHERE auth_sync_password IS NOT NULL AND auth_sync_password NOT LIKE ?")
      .all(`${SYNC_SECRET_PREFIX}%`) as Array<{ id: number; auth_sync_password: string }>;

    if (legacyRows.length === 0) {
      return;
    }

    const update = this.db.prepare("UPDATE users SET auth_sync_password = ? WHERE id = ?");
    this.db.transaction(() => {
      legacyRows.forEach((row) => update.run(this.encryptSyncSecret(row.auth_sync_password), row.id));
    })();
  }

  private ensureUserColumns() {
    const columns = this.db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));

    if (!names.has("auth_user_id")) {
      this.db.exec("ALTER TABLE users ADD COLUMN auth_user_id TEXT");
    }

    if (!names.has("email")) {
      this.db.exec("ALTER TABLE users ADD COLUMN email TEXT");
    }

    if (!names.has("auth_sync_password")) {
      this.db.exec("ALTER TABLE users ADD COLUMN auth_sync_password TEXT");
    }

    if (!names.has("last_login_at")) {
      this.db.exec("ALTER TABLE users ADD COLUMN last_login_at TEXT");
    }
  }

  private ensureCycleColumns() {
    const initialStockColumns = this.db.prepare("PRAGMA table_info(initial_stocks)").all() as Array<{ name: string }>;
    const replenishmentColumns = this.db.prepare("PRAGMA table_info(replenishments)").all() as Array<{ name: string }>;
    const salesColumns = this.db.prepare("PRAGMA table_info(sales)").all() as Array<{ name: string }>;
    const movementColumns = this.db.prepare("PRAGMA table_info(stock_movements)").all() as Array<{ name: string }>;

    if (!new Set(initialStockColumns.map((column) => column.name)).has("cycle_id")) {
      this.db.exec("ALTER TABLE initial_stocks ADD COLUMN cycle_id INTEGER");
    }

    if (!new Set(replenishmentColumns.map((column) => column.name)).has("cycle_id")) {
      this.db.exec("ALTER TABLE replenishments ADD COLUMN cycle_id INTEGER");
    }

    if (!new Set(salesColumns.map((column) => column.name)).has("cycle_id")) {
      this.db.exec("ALTER TABLE sales ADD COLUMN cycle_id INTEGER");
    }

    if (!new Set(movementColumns.map((column) => column.name)).has("cycle_id")) {
      this.db.exec("ALTER TABLE stock_movements ADD COLUMN cycle_id INTEGER");
    }
  }

  private ensureReplenishmentLotColumns() {
    const replenishmentColumns = this.db.prepare("PRAGMA table_info(replenishments)").all() as Array<{ name: string }>;
    const names = new Set(replenishmentColumns.map((column) => column.name));

    if (!names.has("lot_number")) {
      this.db.exec("ALTER TABLE replenishments ADD COLUMN lot_number TEXT");
    }

    if (!names.has("transport_total")) {
      this.db.exec("ALTER TABLE replenishments ADD COLUMN transport_total REAL NOT NULL DEFAULT 0");
    }
  }

  /** Selling by the pack: pack settings on the product, pack sold on the sale line. */
  private ensurePackColumns() {
    const addMissing = (table: string, columns: Array<[string, string]>) => {
      const names = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name));
      columns.forEach(([name, type]) => {
        if (!names.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
      });
    };
    addMissing("products", [["pack_label", "TEXT"], ["pack_size", "INTEGER"], ["pack_price", "REAL"]]);
    addMissing("sale_items", [["pack_label", "TEXT"], ["pack_count", "INTEGER"], ["pack_size", "INTEGER"]]);
  }

  /** Currency of the A4 invoice of a sale. The sale, the cash and the reports stay in francs. */
  setSaleInvoiceCurrency(saleId: number, currency: DocumentCurrency, rate: number | null): SaleDetail | null {
    this.requirePermission("manage_sales");
    if (!isDocumentCurrency(currency)) {
      throw new Error("Monnaie inconnue.");
    }
    const value = currency === "USD" ? normalizeRate(rate) : null;
    const sale = this.db.prepare("SELECT reference FROM sales WHERE id = ?").get(saleId) as { reference: string } | undefined;
    if (!sale) {
      throw new Error("Vente introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    this.db.prepare("UPDATE sales SET invoice_currency = ?, invoice_rate = ? WHERE id = ?").run(currency, value, saleId);
    this.logAction(
      this.getActorUserId(),
      "update",
      "sales",
      saleId,
      value ? `Facture ${sale.reference} imprimee en dollars (${rateText(value)})` : `Facture ${sale.reference} imprimee en francs`
    );
    return this.getSaleDetail(saleId);
  }

  /** Clients who get other numbers (RCCM, Id. Nat, N° Impot, phone) on their documents, or none. */
  private ensureClientDocumentProfilesTable() {
    const existed = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'client_document_profiles'").get();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS client_document_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_key TEXT NOT NULL,
        client_name TEXT NOT NULL,
        rccm TEXT,
        id_nat TEXT,
        impot TEXT,
        phone TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_client_document_profiles_key ON client_document_profiles(client_key);
    `);
    // Settings made on another PC before this version: read the cloud from the start once to get them.
    const syncedBefore = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'row_sync_state'").get();
    if (!existed && syncedBefore) this.db.prepare("UPDATE row_sync_state SET last_pulled_version = 0 WHERE id = 1").run();
  }

  listClientDocumentProfiles(): ClientDocumentProfile[] {
    this.requireAuthenticatedUser();
    return (
      this.db
        .prepare("SELECT id, client_key, client_name, rccm, id_nat, impot, phone FROM client_document_profiles ORDER BY client_name COLLATE NOCASE ASC")
        .all() as Array<{ id: number; client_key: string; client_name: string; rccm: string | null; id_nat: string | null; impot: string | null; phone: string | null }>
    ).map((row) => ({
      id: row.id,
      clientKey: row.client_key,
      clientName: row.client_name,
      rccm: row.rccm,
      idNat: row.id_nat,
      impot: row.impot,
      phone: row.phone,
    }));
  }

  /** Numbers printed on the documents of this client. */
  getCompanyInfoFor(clientName: string): CompanyInfo {
    return companyInfoFor(clientName, this.listClientDocumentProfiles());
  }

  saveClientDocumentProfile(draft: ClientDocumentProfileDraft): ClientDocumentProfile[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut changer les informations imprimees pour un client.");
    const profile = normalizeClientDocumentProfile(draft);
    const same = this.db.prepare("SELECT id FROM client_document_profiles WHERE client_key = ?").get(profile.clientKey) as { id: number } | undefined;
    if (same && draft.id && same.id !== draft.id) {
      throw new Error(`${profile.clientName} a deja ses informations dans la liste : modifiez-les la.`);
    }
    const targetId = draft.id ?? same?.id;
    const values = [profile.clientKey, profile.clientName, profile.rccm, profile.idNat, profile.impot, profile.phone, new Date().toISOString()];
    if (targetId) {
      this.db
        .prepare("UPDATE client_document_profiles SET client_key = ?, client_name = ?, rccm = ?, id_nat = ?, impot = ?, phone = ?, updated_at = ? WHERE id = ?")
        .run(...values, targetId);
    } else {
      this.db
        .prepare("INSERT INTO client_document_profiles (client_key, client_name, rccm, id_nat, impot, phone, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(...values);
    }
    this.logAction(this.getActorUserId(), "update", "client_document_profiles", targetId ?? 0, `Informations imprimees pour le client ${profile.clientName} modifiees`);
    return this.listClientDocumentProfiles();
  }

  deleteClientDocumentProfile(id: number): ClientDocumentProfile[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut changer les informations imprimees pour un client.");
    const row = this.db.prepare("SELECT client_name FROM client_document_profiles WHERE id = ?").get(id) as { client_name: string } | undefined;
    if (row) {
      this.db.prepare("DELETE FROM client_document_profiles WHERE id = ?").run(id);
      this.logAction(this.getActorUserId(), "delete", "client_document_profiles", id, `Le client ${row.client_name} recoit de nouveau les informations habituelles`);
    }
    return this.listClientDocumentProfiles();
  }

  /** Proforma invoices: price offers, apart from the sales and the stock. */
  private ensureProformaTables() {
    const existed = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'proformas'").get();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS proformas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference TEXT NOT NULL,
        client_name TEXT NOT NULL,
        client_phone TEXT,
        valid_until TEXT,
        note TEXT,
        currency TEXT NOT NULL DEFAULT 'CDF',
        exchange_rate REAL,
        created_at TEXT NOT NULL,
        user_id INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS proforma_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        proforma_id INTEGER NOT NULL,
        product_id INTEGER,
        service_id INTEGER,
        item_name TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'piece',
        pack_label TEXT,
        pack_size INTEGER,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        client_code TEXT,
        FOREIGN KEY (proforma_id) REFERENCES proformas(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL,
        FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_proforma_items_proforma ON proforma_items(proforma_id);

      -- This PC only: last number given, so the number of a deleted proforma is never given to another client.
      CREATE TABLE IF NOT EXISTS proforma_numbers (
        prefix TEXT PRIMARY KEY,
        last_number INTEGER NOT NULL
      );
    `);
    const itemColumns = this.db.prepare("PRAGMA table_info(proforma_items)").all() as Array<{ name: string }>;
    const addedCode = !itemColumns.some((column) => column.name === "client_code");
    if (addedCode) this.db.exec("ALTER TABLE proforma_items ADD COLUMN client_code TEXT");
    const hasColumn = (table: string, column: string) =>
      (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((entry) => entry.name === column);
    const addedCurrency = !hasColumn("proformas", "currency");
    if (addedCurrency) {
      this.db.exec("ALTER TABLE proformas ADD COLUMN currency TEXT NOT NULL DEFAULT 'CDF'");
      this.db.exec("ALTER TABLE proformas ADD COLUMN exchange_rate REAL");
    }
    const addedInvoiceCurrency = !hasColumn("sales", "invoice_currency");
    if (addedInvoiceCurrency) {
      this.db.exec("ALTER TABLE sales ADD COLUMN invoice_currency TEXT");
      this.db.exec("ALTER TABLE sales ADD COLUMN invoice_rate REAL");
    }
    // The previous version may already have synced past proformas made on another PC: read the cloud from the start once.
    const syncedBefore = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'row_sync_state'").get();
    if ((!existed || addedCode || addedCurrency || addedInvoiceCurrency) && syncedBefore) this.db.prepare("UPDATE row_sync_state SET last_pulled_version = 0 WHERE id = 1").run();
  }

  listProformas(): Proforma[] {
    this.requireAuthenticatedUser();
    const itemsByProforma = new Map<number, ProformaItem[]>();
    (
      this.db
        .prepare(`
          SELECT pi.id, pi.proforma_id, pi.product_id, pi.service_id, pi.item_name, pi.unit, pi.pack_label, pi.pack_size, pi.quantity, pi.unit_price,
                 pi.client_code AS product_code
          FROM proforma_items pi
          ORDER BY pi.id ASC
        `)
        .all() as Array<{
        product_code: string | null;
        id: number;
        proforma_id: number;
        product_id: number | null;
        service_id: number | null;
        item_name: string;
        unit: string;
        pack_label: string | null;
        pack_size: number | null;
        quantity: number;
        unit_price: number;
      }>
    ).forEach((row) => {
      const item: ProformaItem = {
        id: row.id,
        productId: row.product_id,
        productCode: row.product_code ?? "",
        serviceId: row.service_id,
        itemName: row.item_name,
        unit: row.unit,
        packLabel: row.pack_label,
        packSize: row.pack_size,
        quantity: Number(row.quantity),
        unitPrice: Number(row.unit_price),
      };
      const list = itemsByProforma.get(row.proforma_id);
      if (list) list.push(item);
      else itemsByProforma.set(row.proforma_id, [item]);
    });

    return (
      this.db
        .prepare(`
          SELECT p.id, p.reference, p.client_name, p.client_phone, p.valid_until, p.note, p.created_at, p.currency, p.exchange_rate, u.full_name AS user_name
          FROM proformas p
          LEFT JOIN users u ON u.id = p.user_id
          ORDER BY datetime(p.created_at) DESC, p.id DESC
        `)
        .all() as Array<{
        id: number;
        reference: string;
        client_name: string;
        client_phone: string | null;
        valid_until: string | null;
        currency: string | null;
        exchange_rate: number | null;
        note: string | null;
        created_at: string;
        user_name: string | null;
      }>
    ).map((row) => ({
      id: row.id,
      reference: row.reference,
      clientName: row.client_name,
      clientPhone: row.client_phone ?? "",
      validUntil: row.valid_until,
      currency: row.currency === "USD" ? "USD" : "CDF",
      exchangeRate: row.exchange_rate === null ? null : Number(row.exchange_rate),
      note: row.note ?? "",
      createdAt: row.created_at,
      userName: row.user_name ?? "",
      items: itemsByProforma.get(row.id) ?? [],
    }));
  }

  /** Creates a proforma or replaces its lines. No sale, no stock movement. */
  saveProforma(draft: ProformaDraft): Proforma[] {
    this.requirePermission("manage_sales");
    const actor = this.requireAuthenticatedUser();
    const existing = draft.id ? this.listProformas().find((entry) => entry.id === draft.id) : undefined;
    if (draft.id && !existing) {
      throw new Error("Proforma introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    const proforma = normalizeProformaDraft(
      draft,
      { products: this.listProducts(), services: this.listServices() },
      {
        canSetPrices: canPriceAndDeleteProformas(actor.role),
        previousItems: existing?.items ?? [],
        previousCurrency: existing?.currency,
        previousRate: existing?.exchangeRate ?? null,
      }
    );
    const userId = this.getActorUserId();

    this.db.transaction(() => {
      let proformaId: number;
      let reference: string;
      if (existing) {
        proformaId = existing.id;
        reference = existing.reference;
        this.db
          .prepare("UPDATE proformas SET client_name = ?, client_phone = ?, valid_until = ?, note = ?, currency = ?, exchange_rate = ? WHERE id = ?")
          .run(proforma.clientName, proforma.clientPhone || null, proforma.validUntil, proforma.note || null, proforma.currency, proforma.exchangeRate, proformaId);
        this.db.prepare("DELETE FROM proforma_items WHERE proforma_id = ?").run(proformaId);
      } else {
        reference = this.generateProformaReference();
        proformaId = Number(
          this.db
            .prepare("INSERT INTO proformas (reference, client_name, client_phone, valid_until, note, created_at, user_id, currency, exchange_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(reference, proforma.clientName, proforma.clientPhone || null, proforma.validUntil, proforma.note || null, new Date().toISOString(), userId, proforma.currency, proforma.exchangeRate)
            .lastInsertRowid
        );
      }
      const insertItem = this.db.prepare(`
        INSERT INTO proforma_items (proforma_id, product_id, service_id, item_name, unit, pack_label, pack_size, quantity, unit_price, client_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      proforma.items.forEach((item) =>
        insertItem.run(proformaId, item.productId, item.serviceId, item.itemName, item.unit, item.packLabel, item.packSize, item.quantity, item.unitPrice, item.productCode || null)
      );
      this.logAction(
        userId,
        existing ? "update" : "create",
        "proformas",
        proformaId,
        `${existing ? "Modification" : "Creation"} de la proforma ${reference} pour ${proforma.clientName} : ${formatMoney(proformaTotal(proforma), proforma.currency)}`
      );
    })();

    return this.listProformas();
  }

  deleteProformas(ids: number[]): Proforma[] {
    if (!canPriceAndDeleteProformas(this.requireAuthenticatedUser().role)) {
      throw new Error("Seul un administrateur peut supprimer une proforma.");
    }
    const wanted = new Set(ids.map(Number));
    const entries = this.listProformas().filter((entry) => wanted.has(entry.id));
    this.db.transaction(() => {
      entries.forEach((entry) => {
        this.db.prepare("DELETE FROM proforma_items WHERE proforma_id = ?").run(entry.id);
        this.db.prepare("DELETE FROM proformas WHERE id = ?").run(entry.id);
        this.logAction(
          this.getActorUserId(),
          "delete",
          "proformas",
          entry.id,
          `Suppression de la proforma ${entry.reference} (${entry.clientName}, ${formatMoney(proformaTotal(entry), entry.currency)})`
        );
      });
    })();
    return this.listProformas();
  }

  private generateProformaReference() {
    const deviceCode = this.getDeviceCode();
    if (!deviceCode) {
      throw new Error(
        "Ce poste n'a pas encore de code (P1, P2...). Le super administrateur doit le definir dans Stock initial > Code poste avant la premiere proforma."
      );
    }
    const prefix = proformaReferencePrefix(new Date().getFullYear(), deviceCode);
    const references = (this.db.prepare("SELECT reference FROM proformas WHERE reference LIKE ?").all(`${prefix}%`) as Array<{ reference: string }>).map(
      (row) => row.reference
    );
    const last = this.db.prepare("SELECT last_number FROM proforma_numbers WHERE prefix = ?").get(prefix) as { last_number: number } | undefined;
    const number = Math.max(nextPurchaseOrderNumber(references, prefix), (last?.last_number ?? 0) + 1);
    this.db
      .prepare("INSERT INTO proforma_numbers (prefix, last_number) VALUES (?, ?) ON CONFLICT (prefix) DO UPDATE SET last_number = excluded.last_number")
      .run(prefix, number);
    return buildProformaReference(prefix, number);
  }

  /** Signature and stamp. Not in the backups: a backup is a readable file, the signature must not leave this way. */
  private ensureDocumentMarksTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS document_marks (
        kind TEXT PRIMARY KEY,
        image TEXT,
        updated_at TEXT,
        changed_at TEXT NOT NULL,
        dirty INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  private readDocumentMark(kind: DocumentMarkKind) {
    const row = this.db.prepare("SELECT image, updated_at, changed_at, dirty FROM document_marks WHERE kind = ?").get(kind) as
      | { image: string | null; updated_at: string | null; changed_at: string; dirty: number }
      | undefined;
    if (!row) return null;
    // The signature is encrypted with the Windows account key, like the sync passwords.
    const image = kind === "signature" ? this.decryptSyncSecret(row.image) : row.image;
    return { image: isDocumentMarkImage(image) ? image : null, unreadable: Boolean(row.image) && !isDocumentMarkImage(image), row };
  }

  private writeDocumentMark(kind: DocumentMarkKind, image: string | null, updatedAt: string | null, dirty: boolean) {
    const stored = kind === "signature" && image ? this.encryptSyncSecret(image) : image;
    if (image && !stored) {
      throw new Error("Windows ne permet pas de proteger la signature sur ce PC. Elle n'a pas ete enregistree.");
    }
    this.db
      .prepare(
        `INSERT INTO document_marks (kind, image, updated_at, changed_at, dirty) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (kind) DO UPDATE SET image = excluded.image, updated_at = excluded.updated_at, changed_at = excluded.changed_at, dirty = excluded.dirty`
      )
      .run(kind, stored, updatedAt, new Date().toISOString(), dirty ? 1 : 0);
  }

  /** Everyone prints the stamp; only the super admin gets the signature. */
  getDocumentMarks(): DocumentMarks {
    const actor = this.requireAuthenticatedUser();
    return {
      cachet: this.readDocumentMark("cachet")?.image ?? null,
      signature: actor.role === "Super admin" ? this.readDocumentMark("signature")?.image ?? null : null,
    };
  }

  saveDocumentMark(kind: DocumentMarkKind, image: string | null): DocumentMarks {
    this.requireSuperAdminAccess("Seul le super administrateur peut changer la signature et le cachet.");
    assertDocumentMark(kind, image);
    this.writeDocumentMark(kind, image, null, true);
    this.logAction(
      this.getActorUserId(),
      image ? "update" : "delete",
      "document_marks",
      0,
      `${kind === "signature" ? "Signature" : "Cachet"} des documents : image ${image ? "enregistree" : "supprimee"}`
    );
    return this.getDocumentMarks();
  }

  listDocumentMarksToSend() {
    if (this.requireAuthenticatedUser().role !== "Super admin") return [];
    return (["signature", "cachet"] as const).flatMap((kind) => {
      const mark = this.readDocumentMark(kind);
      return mark && mark.row.dirty && !mark.unreadable ? [{ kind, image: mark.image, changedAt: mark.row.changed_at }] : [];
    });
  }

  finishDocumentMarkSend(kind: DocumentMarkKind, changedAt: string, updatedAt: string) {
    this.requireSuperAdminAccess("Seul le super administrateur peut envoyer la signature et le cachet.");
    // Changed again while it was being sent: still to send.
    this.db.prepare("UPDATE document_marks SET dirty = 0, updated_at = ? WHERE kind = ? AND changed_at = ?").run(updatedAt, kind, changedAt);
  }

  listDocumentMarkVersions(): Array<{ kind: DocumentMarkKind; updatedAt: string | null }> {
    this.requireAuthenticatedUser();
    return (["signature", "cachet"] as const).map((kind) => {
      const mark = this.readDocumentMark(kind);
      // Unreadable after a Windows account change: asked again from the cloud.
      return { kind, updatedAt: mark && !mark.unreadable ? mark.row.updated_at : null };
    });
  }

  /** Image received from the cloud. A change made here and not sent yet is kept. */
  storeDocumentMark(kind: DocumentMarkKind, image: string | null, updatedAt: string) {
    const actor = this.requireAuthenticatedUser();
    assertDocumentMark(kind, image);
    if (kind === "signature" && actor.role !== "Super admin") return;
    const current = this.readDocumentMark(kind);
    if (current?.row.dirty && !current.unreadable) return;
    this.writeDocumentMark(kind, image, updatedAt, false);
  }

  /** Purchase orders to suppliers: the order, then one line per article. */
  private ensurePurchaseOrderTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS purchase_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference TEXT NOT NULL,
        supplier TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'brouillon',
        note TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT,
        received_at TEXT,
        receipts_count INTEGER NOT NULL DEFAULT 0,
        user_id INTEGER,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        product_id INTEGER,
        item_name TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'piece',
        pack_label TEXT,
        pack_size INTEGER,
        quantity REAL NOT NULL,
        quantity_received REAL NOT NULL DEFAULT 0,
        note TEXT,
        FOREIGN KEY (order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_purchase_order_items_order ON purchase_order_items(order_id);
      CREATE INDEX IF NOT EXISTS idx_purchase_order_items_product ON purchase_order_items(product_id);

      CREATE TABLE IF NOT EXISTS purchase_order_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        storage_path TEXT NOT NULL,
        added_at TEXT NOT NULL,
        user_id INTEGER,
        FOREIGN KEY (order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_order_files_order ON purchase_order_files(order_id);

      -- This PC only: files still to send to (or remove from) the cloud.
      CREATE TABLE IF NOT EXISTS purchase_order_file_transfers (
        storage_path TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        mime_type TEXT NOT NULL
      );
    `);

    const hasColumn = (table: string, column: string) =>
      (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((entry) => entry.name === column);
    const missingColumns = [
      ["purchase_orders", "quoted_at", "TEXT"],
      ["purchase_orders", "quote_note", "TEXT"],
      ["purchase_orders", "quote_usd_rate", "REAL"],
      ["purchase_order_items", "quoted_price", "REAL"],
      ["purchase_order_items", "quoted_lot_price", "REAL"],
      ["purchase_order_items", "quoted_lot_size", "INTEGER"],
    ].filter(([table, column]) => !hasColumn(table, column));
    if (missingColumns.length > 0) {
      this.db.transaction(() => {
        missingColumns.forEach(([table, column, type]) => this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`));
        // The previous version may already have received orders priced on another PC, without their prices.
        // Read the cloud from the start once, or these prices would be missing here (then erased everywhere).
        const syncedBefore = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'row_sync_state'").get();
        if (syncedBefore) this.db.prepare("UPDATE row_sync_state SET last_pulled_version = 0 WHERE id = 1").run();
      })();
    }
  }

  /** Credit sales: down payment and due day on the sale, repayments in their own table. */
  private ensureCreditColumns() {
    const names = new Set((this.db.prepare("PRAGMA table_info(sales)").all() as Array<{ name: string }>).map((column) => column.name));

    // NULL amount_paid = paid in full (every sale made before credit existed).
    if (!names.has("amount_paid")) {
      this.db.exec("ALTER TABLE sales ADD COLUMN amount_paid REAL");
    }

    if (!names.has("due_date")) {
      this.db.exec("ALTER TABLE sales ADD COLUMN due_date TEXT");
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS debt_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        paid_at TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'Especes',
        note TEXT,
        user_id INTEGER,
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_debt_payments_sale ON debt_payments(sale_id);
    `);
  }

  /** Cancelled sales, in their own table: two PCs changing the same sale cannot erase a cancellation. */
  private ensureSaleCancellationsTable() {
    const existed = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sale_cancellations'").get();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sale_cancellations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL,
        reason TEXT NOT NULL,
        cancelled_at TEXT NOT NULL,
        cancelled_by TEXT NOT NULL DEFAULT '',
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sale_cancellations_sale ON sale_cancellations(sale_id);
    `);
    // Sales cancelled on another PC before this version: read the cloud from the start once to get them.
    const syncedBefore = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'row_sync_state'").get();
    if (!existed && syncedBefore) this.db.prepare("UPDATE row_sync_state SET last_pulled_version = 0 WHERE id = 1").run();
  }

  /** The sale stays in the list, its articles go back in stock and it counts in no total. */
  cancelSale(saleId: number, reason: string): SaleDetail | null {
    this.requirePermission("manage_sales");
    const sale = this.getSaleDetail(saleId);
    if (!sale) {
      throw new Error("Vente introuvable. Elle a peut-etre ete supprimee sur un autre poste.");
    }
    if (sale.cancellation) {
      throw new Error("Cette vente est deja annulee.");
    }
    const userId = this.getActorUserId();
    const actor = userId ? this.getUserRowById(userId) : undefined;
    const text = validateSaleCancellation(actor?.role as UserRole | undefined, sale.soldOn, toLocalDay(), reason);

    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO sale_cancellations (sale_id, reason, cancelled_at, cancelled_by) VALUES (?, ?, ?, ?)")
        .run(saleId, text, new Date().toISOString(), actor?.full_name ?? "");
      // Without its stock movements the sale no longer takes anything out. Doing it twice changes nothing.
      this.db.prepare("DELETE FROM stock_movements WHERE source_table = 'sales' AND source_id = ? AND movement_type = 'vente'").run(saleId);
      this.logAction(userId, "cancel", "sales", saleId, `Vente ${sale.reference} annulee (${sale.amount} FC). Motif : ${text}`);
    })();
    return this.getSaleDetail(saleId);
  }

  private ensureAuditLogColumns() {
    const columns = this.db.prepare("PRAGMA table_info(audit_logs)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));

    if (!names.has("actor_name")) {
      this.db.exec("ALTER TABLE audit_logs ADD COLUMN actor_name TEXT");
    }

    if (!names.has("actor_username")) {
      this.db.exec("ALTER TABLE audit_logs ADD COLUMN actor_username TEXT");
    }

    if (!names.has("source_device")) {
      this.db.exec("ALTER TABLE audit_logs ADD COLUMN source_device TEXT");
    }

    if (!names.has("source_platform")) {
      this.db.exec("ALTER TABLE audit_logs ADD COLUMN source_platform TEXT");
    }

    if (!names.has("synced_at")) {
      this.db.exec("ALTER TABLE audit_logs ADD COLUMN synced_at TEXT");
      const syncRow = this.db
        .prepare("SELECT last_synced_at FROM sync_settings WHERE id = 1")
        .get() as { last_synced_at: string | null } | undefined;
      const lastSyncedAt = syncRow?.last_synced_at ?? null;

      if (lastSyncedAt) {
        this.db
          .prepare("UPDATE audit_logs SET synced_at = created_at WHERE synced_at IS NULL AND created_at <= ?")
          .run(lastSyncedAt);
      }
    }
  }

  private ensureInventoryCycleSeed() {
    const count = this.db.prepare("SELECT COUNT(*) AS count FROM inventory_cycles").get() as { count: number };

    if (count.count === 0) {
      this.db
        .prepare("INSERT INTO inventory_cycles (label, started_at, user_id) VALUES (?, ?, ?)")
        .run("Cycle 1", new Date().toISOString(), this.getActorUserId());
    }

    this.db.exec(`
      UPDATE initial_stocks
      SET cycle_id = COALESCE(cycle_id, 1)
      WHERE cycle_id IS NULL;

      UPDATE replenishments
      SET cycle_id = COALESCE(cycle_id, 1)
      WHERE cycle_id IS NULL;

      UPDATE sales
      SET cycle_id = COALESCE(cycle_id, 1)
      WHERE cycle_id IS NULL;

      UPDATE stock_movements
      SET cycle_id = COALESCE(cycle_id, 1)
      WHERE cycle_id IS NULL;
    `);
  }

  // No demo data and no default password: a new installation starts empty. The first login uses a
  // Supabase account (internet needed once); the account is then kept on the PC for offline logins,
  // and the first sync brings the shop's data. Users without a local password log in through the cloud.

  private ensureInvoiceSequenceSettings() {
    const now = new Date().toISOString();
    const currentYear = new Date().getFullYear();
    const existing = this.db
      .prepare("SELECT current_year, series_index, next_number FROM invoice_sequence_settings WHERE id = 1")
      .get() as InvoiceSequenceRow | undefined;

    if (!existing) {
      this.db
        .prepare(`
          INSERT INTO invoice_sequence_settings (id, current_year, series_index, next_number, updated_at)
          VALUES (1, ?, 0, 1, ?)
        `)
        .run(currentYear, now);
      return;
    }

    if (existing.current_year !== currentYear) {
      this.db
        .prepare(`
          UPDATE invoice_sequence_settings
          SET current_year = ?, series_index = 0, next_number = 1, updated_at = ?
          WHERE id = 1
        `)
        .run(currentYear, now);
    }
  }

  private ensureSyncSettings() {
    const existing = this.db.prepare("SELECT id FROM sync_settings WHERE id = 1").get() as { id: number } | undefined;

    if (!existing) {
      this.db
        .prepare("INSERT INTO sync_settings (id, last_synced_at, updated_at) VALUES (1, NULL, ?)")
        .run(new Date().toISOString());
    }
  }

  listProducts(): Product[] {
    const rows = this.db
      .prepare(`
        SELECT
          p.id,
          p.code,
          p.name,
          p.category,
          p.purchase_price,
          p.selling_price,
          COALESCE(csv.current_stock, 0) AS quantity,
          p.unit,
          p.alert_threshold,
          p.supplier,
          p.updated_at,
          p.pack_label,
          p.pack_size,
          p.pack_price
        FROM products p
        LEFT JOIN current_stock_view csv ON csv.product_id = p.id
        ORDER BY p.updated_at DESC
      `)
      .all() as ProductRow[];

    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      category: row.category,
      purchasePrice: row.purchase_price,
      sellingPrice: row.selling_price,
      quantity: row.quantity,
      unit: row.unit,
      alertThreshold: row.alert_threshold,
      supplier: row.supplier,
      updatedAt: row.updated_at,
      packLabel: row.pack_label ?? null,
      packSize: row.pack_size ?? null,
      packPrice: row.pack_price ?? null,
    }));
  }

  listServices(): Service[] {
    const rows = this.db
      .prepare(`
        SELECT id, name, category, unit_price, description, active, created_at, updated_at
        FROM services
        ORDER BY active DESC, datetime(updated_at) DESC, name ASC
      `)
      .all() as ServiceRow[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      unitPrice: row.unit_price,
      description: row.description,
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  listCybercafeTariffs(): CybercafeTariff[] {
    const rows = this.db
      .prepare("SELECT id, name, unit_price, active, created_at, updated_at FROM cybercafe_tariffs ORDER BY active DESC, unit_price ASC, name ASC")
      .all() as CybercafeTariffRow[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      unitPrice: Number(row.unit_price),
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  saveCybercafeTariff(draft: CybercafeTariffDraft): CybercafeTariff[] {
    this.requirePermission("manage_inventory");
    const name = draft.name.trim();
    const unitPrice = Number(draft.unitPrice);
    const now = new Date().toISOString();

    if (!name) throw new Error("Le nom du tarif cybercafe est obligatoire.");
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error("Le prix du tarif doit etre superieur a zero.");

    if (draft.id) {
      this.db
        .prepare("UPDATE cybercafe_tariffs SET name = ?, unit_price = ?, active = ?, updated_at = ? WHERE id = ?")
        .run(name, unitPrice, draft.active === false ? 0 : 1, now, draft.id);
      this.logAction(this.getActorUserId(), "update", "cybercafe_tariffs", draft.id, `Mise a jour tarif cybercafe ${name}`);
    } else {
      const result = this.db
        .prepare("INSERT INTO cybercafe_tariffs (name, unit_price, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(name, unitPrice, draft.active === false ? 0 : 1, now, now);
      this.logAction(this.getActorUserId(), "create", "cybercafe_tariffs", Number(result.lastInsertRowid), `Creation tarif cybercafe ${name}`);
    }

    return this.listCybercafeTariffs();
  }

  listCybercafeSales(): CybercafeSale[] {
    const rows = this.db
      .prepare(`
        SELECT cs.id, cs.tariff_id, ct.name AS tariff_name, cs.unit_price, cs.quantity, cs.total_amount,
               cs.sold_at, cs.payment_method, cs.note, u.full_name AS user_name
        FROM cybercafe_sales cs
        INNER JOIN cybercafe_tariffs ct ON ct.id = cs.tariff_id
        LEFT JOIN users u ON u.id = cs.user_id
        ORDER BY datetime(cs.sold_at) DESC, cs.id DESC
      `)
      .all() as CybercafeSaleRow[];

    return rows.map((row) => ({
      id: row.id,
      tariffId: row.tariff_id,
      tariffName: row.tariff_name,
      unitPrice: Number(row.unit_price),
      quantity: row.quantity,
      amount: Number(row.total_amount),
      date: this.formatDate(row.sold_at),
      paymentMethod: row.payment_method,
      note: row.note ?? "",
      userName: row.user_name ?? "Utilisateur",
    }));
  }

  createCybercafeSale(draft: CybercafeSaleDraft): CybercafeSale[] {
    this.requirePermission("manage_sales");
    const tariffId = Number(draft.tariffId);
    const quantity = Number(draft.quantity || 1);
    const manualAmount = Number(draft.amount ?? 0);
    const soldAt = `${draft.date || new Date().toISOString().slice(0, 10)}T12:00:00.000Z`;
    this.db
      .prepare("INSERT OR IGNORE INTO cybercafe_tariffs (name, unit_price, active, created_at, updated_at) VALUES ('Caisse cybercafe journaliere', 1, 1, ?, ?)")
      .run(new Date().toISOString(), new Date().toISOString());
    const tariff = this.db
      .prepare("SELECT id, name, unit_price, active FROM cybercafe_tariffs WHERE id = ? OR (name = 'Caisse cybercafe journaliere' AND ? = 0) LIMIT 1")
      .get(tariffId, tariffId) as { id: number; name: string; unit_price: number; active: number } | undefined;

    if (!tariff || !tariff.active) throw new Error("La caisse journaliere Cybercafe n'est pas configuree. Executez la migration Supabase et relancez l'application.");
    if (!Number.isFinite(manualAmount) || manualAmount <= 0) throw new Error("Le montant de caisse doit etre superieur a zero.");

    const amount = manualAmount;
    const result = this.db
      .prepare(`
        INSERT INTO cybercafe_sales (tariff_id, quantity, unit_price, total_amount, sold_at, payment_method, note, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(tariff.id, quantity, amount, amount, soldAt, draft.paymentMethod || "Especes", draft.note.trim() || null, this.getActorUserId());

    this.logAction(this.getActorUserId(), "create", "cybercafe_sales", Number(result.lastInsertRowid), `Caisse cybercafe journaliere : ${amount} FC`);
    return this.listCybercafeSales();
  }

  listMikhmonSales(): MikhmonSale[] {
    const rows = this.db
      .prepare("SELECT id, sold_at, username, profile, comment, amount FROM mikhmon_sales ORDER BY datetime(sold_at) DESC, id DESC")
      .all() as MikhmonSaleRow[];

    return rows.map((row) => ({
      id: row.id,
      date: row.sold_at.slice(0, 10),
      time: row.sold_at.slice(11, 19),
      username: row.username,
      profile: row.profile,
      comment: row.comment,
      amount: Number(row.amount),
    }));
  }

  importMikhmonCsv(fileName: string, content: string): MikhmonImportSummary {
    this.requirePermission("manage_sales");
    const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
    const headerIndex = lines.findIndex((line) => /\bdate\b/i.test(line) && /\bprice\b/i.test(line));
    if (headerIndex < 0) throw new Error("Le fichier Mikhmon doit contenir les colonnes Date et Price.");

    const headers = this.parseCsvLine(lines[headerIndex]).map((value) => value.trim().toLowerCase());
    const column = (name: string) => headers.findIndex((header) => header === name);
    const dateIndex = column("date");
    const timeIndex = column("time");
    const usernameIndex = column("username");
    const profileIndex = column("profile");
    const commentIndex = column("comment");
    const priceIndex = column("price");
    if (dateIndex < 0 || timeIndex < 0 || usernameIndex < 0 || priceIndex < 0) {
      throw new Error("Colonnes Mikhmon attendues : Date, Time, Username et Price.");
    }

    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO mikhmon_sales
      (sold_at, username, profile, comment, amount, source_key, source_file, imported_at, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const summary: MikhmonImportSummary = { imported: 0, skipped: 0, totalAmount: 0, ticketCount: 0, errors: [] };
    const importedAt = new Date().toISOString();
    const userId = this.getActorUserId();
    const transaction = this.db.transaction(() => {
      lines.slice(headerIndex + 1).forEach((line, offset) => {
        const row = this.parseCsvLine(line);
        const date = row[dateIndex]?.trim() ?? "";
        const time = row[timeIndex]?.trim() ?? "";
        const username = row[usernameIndex]?.trim() ?? "";
        const amount = Number((row[priceIndex] ?? "").replace(/[^0-9.-]/g, ""));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}:\d{2}$/.test(time) || !username || !Number.isFinite(amount) || amount <= 0) {
          summary.errors.push(`Ligne ${headerIndex + offset + 2} ignoree : donnees Mikhmon invalides.`);
          return;
        }
        const profile = profileIndex >= 0 ? row[profileIndex]?.trim() ?? "" : "";
        const comment = commentIndex >= 0 ? row[commentIndex]?.trim() ?? "" : "";
        const sourceKey = crypto.createHash("sha256").update(`${date}|${time}|${username}|${profile}|${comment}|${amount}`).digest("hex");
        const result = insert.run(`${date}T${time}.000Z`, username, profile, comment, amount, sourceKey, fileName, importedAt, userId);
        if (result.changes > 0) {
          summary.imported += 1;
          summary.totalAmount += amount;
          summary.ticketCount += 1;
        } else {
          summary.skipped += 1;
        }
      });
    });
    transaction();
    this.logAction(userId, "import", "mikhmon_sales", 0, `Import Mikhmon ${fileName}: ${summary.imported} ticket(s), ${summary.totalAmount} FC`);
    return summary;
  }

  saveProduct(draft: ProductDraft): Product[] {
    this.requirePermission("manage_inventory");
    const actor = this.requireAuthenticatedUser();
    const now = new Date().toISOString();
    const userId = this.getActorUserId();
    const cycleId = this.getCurrentInventoryCycleId();
    let normalizedDraft = {
      code: draft.code?.trim() || this.generateProductCode(draft.category?.trim() || "Papeterie"),
      name: draft.name.trim(),
      category: draft.category?.trim() || "Papeterie",
      purchasePrice: draft.purchasePrice,
      sellingPrice: draft.sellingPrice,
      quantity: draft.quantity,
      unit: draft.unit?.trim() || "piece",
      alertThreshold: draft.alertThreshold ?? 0,
      supplier: draft.supplier.trim(),
      replenishmentLotNumber: draft.replenishmentLotNumber?.trim() || "",
    };
    const pack = normalizePackSettings(draft);

    const existing = this.db
      .prepare("SELECT id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier FROM products WHERE LOWER(name) = LOWER(?)")
      .get(normalizedDraft.name) as
      | {
          id: number;
          code: string;
          name: string;
          category: string;
          purchase_price: number;
          selling_price: number;
          unit: string;
          alert_threshold: number;
          supplier: string;
        }
      | undefined;

    if (existing) {
      const lotNumber = normalizedDraft.replenishmentLotNumber;
      if (!lotNumber) {
        throw new Error("Le numero de lot est obligatoire pour chaque approvisionnement.");
      }

      if (actor.role !== "Super admin") {
        // Administrators may add quantities only: the purchase price stays the one set by the super admin.
        normalizedDraft = { ...normalizedDraft, purchasePrice: Number(existing.purchase_price) };
      }

      const isMetadataChanged =
        existing.code !== normalizedDraft.code ||
        existing.name !== normalizedDraft.name ||
        existing.category !== normalizedDraft.category ||
        Number(existing.purchase_price) !== Number(normalizedDraft.purchasePrice) ||
        Number(existing.selling_price) !== Number(normalizedDraft.sellingPrice) ||
        existing.unit !== normalizedDraft.unit ||
        Number(existing.alert_threshold) !== Number(normalizedDraft.alertThreshold) ||
        existing.supplier !== normalizedDraft.supplier;

      if (isMetadataChanged && actor.role !== "Super admin") {
        throw new Error("Seul le super administrateur peut modifier un produit existant.");
      }

      this.db
        .prepare(`
          UPDATE products
          SET code = ?, name = ?, category = ?, purchase_price = ?, selling_price = ?, unit = ?,
              alert_threshold = ?, supplier = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(
          normalizedDraft.code,
          normalizedDraft.name,
          normalizedDraft.category,
          normalizedDraft.purchasePrice,
          normalizedDraft.sellingPrice,
          normalizedDraft.unit,
          normalizedDraft.alertThreshold,
          normalizedDraft.supplier,
          now,
          existing.id
        );

      this.recordReplenishment(
        existing.id,
        normalizedDraft.quantity,
        normalizedDraft.purchasePrice,
        normalizedDraft.supplier,
        userId,
        normalizedDraft.replenishmentLotNumber
      );
      this.logAction(userId, "update", "products", existing.id, `Mise a jour produit ${normalizedDraft.name}`);
    } else {
      const result = this.db
        .prepare(`
          INSERT INTO products
          (code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier, created_at, updated_at, pack_label, pack_size, pack_price)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          normalizedDraft.code,
          normalizedDraft.name,
          normalizedDraft.category,
          normalizedDraft.purchasePrice,
          normalizedDraft.sellingPrice,
          normalizedDraft.unit,
          normalizedDraft.alertThreshold,
          normalizedDraft.supplier,
          now,
          now,
          pack.packLabel,
          pack.packSize,
          pack.packPrice
        );

      const productId = Number(result.lastInsertRowid);
      this.recordInitialStock(productId, normalizedDraft.quantity, normalizedDraft.purchasePrice, userId);
      this.logAction(userId, "create", "products", productId, `Creation produit ${normalizedDraft.name}`);
    }

    return this.listProducts();
  }

  saveService(draft: ServiceDraft): Service[] {
    this.requirePermission("manage_inventory");
    const now = new Date().toISOString();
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

    const existing = this.db
      .prepare("SELECT id FROM services WHERE LOWER(name) = LOWER(?) LIMIT 1")
      .get(normalizedName) as { id: number } | undefined;

    if (existing) {
      this.db
        .prepare(`
          UPDATE services
          SET category = ?, unit_price = ?, description = ?, active = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(normalizedCategory, unitPrice, normalizedDescription, draft.active === false ? 0 : 1, now, existing.id);

      this.logAction(this.getActorUserId(), "update", "services", existing.id, `Mise a jour service ${normalizedName}`);
    } else {
      const result = this.db
        .prepare(`
          INSERT INTO services (name, category, unit_price, description, active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(normalizedName, normalizedCategory, unitPrice, normalizedDescription, draft.active === false ? 0 : 1, now, now);

      this.logAction(this.getActorUserId(), "create", "services", Number(result.lastInsertRowid), `Creation service ${normalizedName}`);
    }

    return this.listServices();
  }

  deleteProduct(id: number): Product[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut supprimer un produit.");
    this.db.prepare("DELETE FROM products WHERE id = ?").run(id);
    this.logAction(this.getActorUserId(), "delete", "products", id, "Suppression produit");
    return this.listProducts();
  }

  /** Changes the product information only. Quantities change through initial stock, replenishments and sales. */
  updateProductDetails(id: number, draft: ProductDetailsDraft): Product[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut modifier un produit.");
    const details = normalizeProductDetails(draft);
    const pack = normalizePackSettings(draft);
    const existing = this.db.prepare("SELECT id, name FROM products WHERE id = ?").get(id) as { id: number; name: string } | undefined;
    if (!existing) {
      throw new Error("Ce produit n'existe plus.");
    }

    const nameTaken = this.db
      .prepare("SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND id <> ?")
      .get(details.name, id);
    if (nameTaken) {
      throw new Error(`Un autre produit s'appelle deja "${details.name}".`);
    }
    const codeTaken = this.db.prepare("SELECT id FROM products WHERE code = ? AND id <> ?").get(details.code, id);
    if (codeTaken) {
      throw new Error(`Le code ${details.code} est deja utilise par un autre produit.`);
    }

    this.db
      .prepare(`
        UPDATE products
        SET code = ?, name = ?, category = ?, purchase_price = ?, selling_price = ?, unit = ?,
            alert_threshold = ?, supplier = ?, updated_at = ?, pack_label = ?, pack_size = ?, pack_price = ?
        WHERE id = ?
      `)
      .run(
        details.code,
        details.name,
        details.category,
        details.purchasePrice,
        details.sellingPrice,
        details.unit,
        details.alertThreshold,
        details.supplier,
        new Date().toISOString(),
        pack.packLabel,
        pack.packSize,
        pack.packPrice,
        id
      );
    this.logAction(this.getActorUserId(), "update", "products", id, `Modification produit ${details.name}`);
    return this.listProducts();
  }

  listInitialStocks(): InitialStockItem[] {
    const rows = this.db
      .prepare(`
        SELECT product_id, COALESCE(SUM(quantity), 0) AS quantity
        FROM initial_stocks
        WHERE cycle_id = ?
        GROUP BY product_id
      `)
      .all(this.getCurrentInventoryCycleId()) as Array<{ product_id: number; quantity: number }>;
    return rows.map((row) => ({ productId: row.product_id, quantity: Number(row.quantity) }));
  }

  /**
   * Sets the initial stock of a product for the current cycle. The initial stock row and its stock movement are
   * updated in place (so the current stock follows and the change syncs like any other), and the old value,
   * new value and reason are kept in the activity history.
   */
  correctInitialStock(draft: InitialStockCorrectionDraft): InitialStockItem[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut corriger le stock initial.");
    const quantity = Number(draft.quantity);
    const reason = draft.reason?.trim() ?? "";
    validateInitialStockCorrection(quantity, reason);

    const product = this.db
      .prepare("SELECT id, name, unit, purchase_price FROM products WHERE id = ?")
      .get(draft.productId) as { id: number; name: string; unit: string; purchase_price: number } | undefined;
    if (!product) {
      throw new Error("Ce produit n'existe plus.");
    }

    const userId = this.getActorUserId();
    const cycleId = this.getCurrentInventoryCycleId();
    const rows = this.db
      .prepare("SELECT id, quantity FROM initial_stocks WHERE product_id = ? AND cycle_id = ? ORDER BY id ASC")
      .all(product.id, cycleId) as Array<{ id: number; quantity: number }>;
    const previous = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
    const stock = this.db
      .prepare("SELECT current_stock FROM current_stock_view WHERE product_id = ?")
      .get(product.id) as { current_stock: number } | undefined;
    checkCorrectedStock(product.name, previous, quantity, Number(stock?.current_stock ?? 0));

    const apply = this.db.transaction(() => {
      if (rows.length === 0) {
        this.recordInitialStock(product.id, quantity, product.purchase_price, userId);
        return;
      }

      // Normally one row per product. Two PCs that created the same product each recorded one:
      // the first keeps the corrected quantity, the others go to 0.
      rows.forEach((row, index) => {
        const rowQuantity = index === 0 ? quantity : 0;
        this.db.prepare("UPDATE initial_stocks SET quantity = ? WHERE id = ?").run(rowQuantity, row.id);
        const movement = this.db
          .prepare(
            "UPDATE stock_movements SET quantity = ? WHERE source_table = 'initial_stocks' AND source_id = ? AND movement_type = 'stock_initial'"
          )
          .run(rowQuantity, row.id);
        if (movement.changes === 0 && rowQuantity !== 0) {
          this.db
            .prepare(`
              INSERT INTO stock_movements (product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id)
              VALUES (?, 'stock_initial', ?, 'initial_stocks', ?, ?, ?, ?)
            `)
            .run(product.id, rowQuantity, row.id, new Date().toISOString(), cycleId, userId);
        }
      });
    });
    apply();

    const targetId = rows[0]?.id ?? product.id;
    this.logAction(
      userId,
      "update",
      rows[0] ? "initial_stocks" : "products",
      targetId,
      describeInitialStockCorrection(product.name, product.unit, previous, quantity, reason)
    );
    return this.listInitialStocks();
  }

  listSales(): SaleRecord[] {
    const rows = this.db
      .prepare(`
        SELECT
          s.id,
          s.reference,
          c.name AS client_name,
          s.sold_at,
          s.total_amount,
          s.payment_method,
          (
            SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id
          ) + (
            SELECT COUNT(*) FROM sale_service_items ssi WHERE ssi.sale_id = s.id
          ) AS items_count,${SALE_CREDIT_COLUMNS_SQL}
        FROM sales s
        LEFT JOIN clients c ON c.id = s.client_id
        ORDER BY s.id DESC
      `)
      .all() as SaleRow[];

    // What each sale contains, for the "Detail" column of the sales list (one query for all sales).
    const lines = this.db
      .prepare(`
        SELECT si.sale_id, 0 AS line_order, si.id AS line_id, p.name AS product_name, si.quantity, si.pack_label, si.pack_count, si.line_total
        FROM sale_items si
        INNER JOIN products p ON p.id = si.product_id
        UNION ALL
        SELECT ssi.sale_id, 1 AS line_order, ssi.id AS line_id, sv.name AS product_name, ssi.quantity, NULL AS pack_label, NULL AS pack_count, ssi.line_total
        FROM sale_service_items ssi
        INNER JOIN services sv ON sv.id = ssi.service_id
        ORDER BY sale_id, line_order, line_id
      `)
      .all() as Array<{ sale_id: number; product_name: string; quantity: number; pack_label: string | null; pack_count: number | null; line_total: number }>;
    const linesBySale = new Map<
      number,
      Array<{ productName: string; quantity: number; packLabel: string | null; packCount: number | null; lineTotal: number }>
    >();
    lines.forEach((line) => {
      const saleLines = linesBySale.get(line.sale_id) ?? [];
      saleLines.push({ productName: line.product_name, quantity: line.quantity, packLabel: line.pack_label, packCount: line.pack_count, lineTotal: line.line_total });
      linesBySale.set(line.sale_id, saleLines);
    });

    return rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      clientName: row.client_name ?? "Client comptoir",
      date: this.formatDate(row.sold_at),
      amount: row.total_amount,
      paymentMethod: row.payment_method,
      itemsCount: row.items_count,
      itemsSummary: summarizeSaleLines(linesBySale.get(row.id) ?? []),
      lines: (linesBySale.get(row.id) ?? []).map((line) => ({ name: line.productName, amount: line.lineTotal })),
      ...this.mapSaleCredit(row),
    }));
  }

  /** Credit part of a sale: paid so far, still owed, status. */
  private mapSaleCredit(row: SaleRow) {
    const isCredit = isCreditPaymentMethod(row.payment_method);
    const unpaid = isCredit ? computeBalanceDue(row.total_amount, row.amount_paid ?? 0, Number(row.repaid ?? 0)) : 0;
    const cancelled = Boolean(row.cancelled_at);
    const balanceDue = cancelled ? 0 : unpaid;
    return {
      isCredit,
      cancellation: cancelled
        ? { reason: row.cancel_reason ?? "", date: this.formatDateTime(String(row.cancelled_at)), userName: row.cancelled_by ?? "" }
        : null,
      amountPaid: roundMoney(row.total_amount - unpaid),
      balanceDue,
      dueDate: isCredit ? row.due_date : null,
      clientPhone: row.client_phone ?? "",
      soldOn: toLocalDay(new Date(row.sold_at)),
      status: (balanceDue > 0 ? "En attente" : "Payee") as "Payee" | "En attente",
    };
  }

  listDebtPayments(saleId?: number): DebtPayment[] {
    this.requireAuthenticatedUser();
    const rows = this.db
      .prepare(`
        SELECT dp.id, dp.sale_id, s.reference, c.name AS client_name, dp.amount, dp.paid_at, dp.payment_method, dp.note,
               u.full_name AS user_name
        FROM debt_payments dp
        INNER JOIN sales s ON s.id = dp.sale_id
        LEFT JOIN clients c ON c.id = s.client_id
        LEFT JOIN users u ON u.id = dp.user_id
        WHERE (? IS NULL OR dp.sale_id = ?)
        ORDER BY datetime(dp.paid_at) DESC, dp.id DESC
      `)
      .all(saleId ?? null, saleId ?? null) as DebtPaymentRow[];

    return rows.map((row) => ({
      id: row.id,
      saleId: row.sale_id,
      saleReference: row.reference,
      clientName: row.client_name ?? "Client comptoir",
      amount: row.amount,
      paidAt: row.paid_at,
      paidOn: toLocalDay(new Date(row.paid_at)),
      date: this.formatDateTime(row.paid_at),
      paymentMethod: row.payment_method,
      note: row.note ?? "",
      userName: row.user_name ?? "",
    }));
  }

  /** A client pays all or part of a debt. Anyone who sells can receive it. */
  createDebtPayment(draft: DebtPaymentDraft): DebtPayment[] {
    this.requirePermission("manage_sales");
    const sale = this.db
      .prepare(`
        SELECT s.id, s.reference, c.name AS client_name, s.sold_at, s.total_amount, s.payment_method, 0 AS items_count,${SALE_CREDIT_COLUMNS_SQL}
        FROM sales s
        LEFT JOIN clients c ON c.id = s.client_id
        WHERE s.id = ?
      `)
      .get(draft.saleId) as SaleRow | undefined;

    if (!sale) {
      throw new Error("Vente introuvable.");
    }

    if (sale.cancelled_at) {
      throw new Error("Cette vente est annulee : il n'y a plus rien a encaisser.");
    }

    if (!isCreditPaymentMethod(sale.payment_method)) {
      throw new Error("Cette vente n'a pas ete faite a credit.");
    }

    const balanceDue = computeBalanceDue(sale.total_amount, sale.amount_paid ?? 0, Number(sale.repaid ?? 0));
    const amount = validateRepaymentAmount(draft.amount, balanceDue);
    const userId = this.getActorUserId();
    const paidAt = new Date().toISOString();
    const result = this.db
      .prepare("INSERT INTO debt_payments (sale_id, amount, paid_at, payment_method, note, user_id) VALUES (?, ?, ?, ?, ?, ?)")
      .run(sale.id, amount, paidAt, draft.paymentMethod?.trim() || "Especes", draft.note?.trim() || null, userId);
    const remaining = roundMoney(balanceDue - amount);

    this.logAction(
      userId,
      "create",
      "debt_payments",
      Number(result.lastInsertRowid),
      `Versement de ${amount} FC sur la vente ${sale.reference} (${sale.client_name ?? "Client"}) : ${remaining > 0 ? `reste ${remaining} FC` : "dette soldee"}`
    );

    return this.listDebtPayments();
  }

  listPurchaseOrders(): PurchaseOrder[] {
    this.requireAuthenticatedUser();
    const orders = this.db
      .prepare(`
        SELECT po.id, po.reference, po.supplier, po.status, po.note, po.created_at, po.sent_at, po.received_at,
               po.receipts_count, po.quoted_at, po.quote_note, po.quote_usd_rate, u.full_name AS user_name
        FROM purchase_orders po
        LEFT JOIN users u ON u.id = po.user_id
        ORDER BY datetime(po.created_at) DESC, po.id DESC
      `)
      .all() as PurchaseOrderRow[];
    const items = this.db
      .prepare(`
        SELECT poi.id, poi.order_id, poi.product_id, p.code AS product_code, poi.item_name, poi.unit, poi.pack_label,
               poi.pack_size, poi.quantity, poi.quantity_received, poi.quoted_price, poi.quoted_lot_price, poi.quoted_lot_size, poi.note
        FROM purchase_order_items poi
        LEFT JOIN products p ON p.id = poi.product_id
        ORDER BY poi.id ASC
      `)
      .all() as PurchaseOrderItemRow[];
    const files = this.db
      .prepare(`
        SELECT pof.id, pof.order_id, pof.file_name, pof.mime_type, pof.size_bytes, pof.storage_path, pof.added_at,
               u.full_name AS user_name,
               EXISTS (SELECT 1 FROM purchase_order_file_transfers t WHERE t.storage_path = pof.storage_path AND t.action = 'upload') AS pending_upload
        FROM purchase_order_files pof
        LEFT JOIN users u ON u.id = pof.user_id
        ORDER BY pof.added_at ASC, pof.id ASC
      `)
      .all() as PurchaseOrderFileRow[];

    const filesByOrder = new Map<number, PurchaseOrderFileRow[]>();
    files.forEach((file) => filesByOrder.set(file.order_id, [...(filesByOrder.get(file.order_id) ?? []), file]));
    const itemsByOrder = new Map<number, PurchaseOrderItemRow[]>();
    items.forEach((item) => itemsByOrder.set(item.order_id, [...(itemsByOrder.get(item.order_id) ?? []), item]));

    return orders.map((order) => ({
      id: order.id,
      reference: order.reference,
      supplier: order.supplier,
      status: isPurchaseOrderStatus(order.status) ? order.status : "brouillon",
      note: order.note ?? "",
      createdAt: order.created_at,
      sentAt: order.sent_at,
      receivedAt: order.received_at,
      receiptsCount: Number(order.receipts_count ?? 0),
      userName: order.user_name ?? "",
      quotedAt: order.quoted_at,
      quoteNote: order.quote_note ?? "",
      quoteUsdRate: order.quote_usd_rate ? Number(order.quote_usd_rate) : null,
      files: (filesByOrder.get(order.id) ?? []).map((file) => ({
        id: file.id,
        fileName: file.file_name,
        mimeType: file.mime_type,
        sizeBytes: Number(file.size_bytes),
        storagePath: file.storage_path,
        addedAt: file.added_at,
        userName: file.user_name ?? "",
        pendingUpload: Boolean(file.pending_upload),
      })),
      items: (itemsByOrder.get(order.id) ?? []).map((item) => ({
        id: item.id,
        productId: item.product_id,
        productCode: item.product_code ?? "",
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
    }));
  }

  private getPurchaseOrder(orderId: number) {
    const order = this.listPurchaseOrders().find((entry) => entry.id === orderId);
    if (!order) {
      throw new Error("Bon de commande introuvable. Il a peut-etre ete supprime sur un autre poste.");
    }
    return order;
  }

  /** Creates a draft order, or replaces the lines of a draft. */
  savePurchaseOrder(draft: PurchaseOrderDraft): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const products = this.db.prepare("SELECT id, name, unit FROM products").all() as Array<{ id: number; name: string; unit: string }>;
    const order = normalizePurchaseOrderDraft(draft, products);
    const userId = this.getActorUserId();
    const now = new Date().toISOString();

    const saveTransaction = this.db.transaction(() => {
      let orderId: number;
      let reference: string;
      let previousItems: PurchaseOrder["items"] = [];
      if (order.id) {
        const existing = this.getPurchaseOrder(order.id);
        if (existing.status !== "brouillon") {
          throw new Error("Seul un bon en brouillon peut etre modifie. Remettez-le d'abord en brouillon.");
        }
        orderId = existing.id;
        reference = existing.reference;
        previousItems = existing.items;
        this.db.prepare("UPDATE purchase_orders SET supplier = ?, note = ? WHERE id = ?").run(order.supplier, order.note || null, orderId);
        this.db.prepare("DELETE FROM purchase_order_items WHERE order_id = ?").run(orderId);
      } else {
        reference = this.generatePurchaseOrderReference();
        const result = this.db
          .prepare("INSERT INTO purchase_orders (reference, supplier, status, note, created_at, receipts_count, user_id) VALUES (?, ?, 'brouillon', ?, ?, 0, ?)")
          .run(reference, order.supplier, order.note || null, now, userId);
        orderId = Number(result.lastInsertRowid);
      }

      const insertItem = this.db.prepare(`
        INSERT INTO purchase_order_items (order_id, product_id, item_name, unit, pack_label, pack_size, quantity, quantity_received, note, quoted_price, quoted_lot_price, quoted_lot_size)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      `);
      order.items.forEach((item) => {
        const kept = keptQuotedPrice(previousItems, item);
        insertItem.run(
          orderId, item.productId, item.itemName, item.unit, item.packLabel, item.packSize, item.quantity, item.note || null,
          kept.quotedPrice, kept.quotedLotPrice, kept.quotedLotSize
        );
      });

      this.logAction(
        userId,
        order.id ? "update" : "create",
        "purchase_orders",
        orderId,
        `${order.id ? "Modification" : "Creation"} du bon de commande ${reference} pour ${order.supplier} (${order.items.length} article(s))`
      );
    });
    saveTransaction();

    return this.listPurchaseOrders();
  }

  setPurchaseOrderStatus(orderId: number, status: PurchaseOrderStatus): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const order = this.getPurchaseOrder(orderId);
    if (!canChangePurchaseOrderStatus(order.status, status, order.receiptsCount > 0)) {
      throw new Error(
        `Impossible de passer le bon ${order.reference} de "${PURCHASE_ORDER_STATUS_LABELS[order.status]}" a "${PURCHASE_ORDER_STATUS_LABELS[status] ?? status}".`
      );
    }
    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE purchase_orders
        SET status = @status,
            sent_at = CASE WHEN @status = 'envoyee' THEN @now WHEN @status = 'brouillon' THEN NULL ELSE sent_at END,
            received_at = CASE WHEN @status = 'recue' THEN @now ELSE received_at END
        WHERE id = @id
      `)
      .run({ status, now, id: orderId });
    this.logAction(
      this.getActorUserId(),
      "update",
      "purchase_orders",
      orderId,
      `Bon de commande ${order.reference} (${order.supplier}) : ${PURCHASE_ORDER_STATUS_LABELS[status].toLowerCase()}`
    );
    return this.listPurchaseOrders();
  }

  /** Only drafts and cancelled orders can be deleted: sent orders stay as a record. */
  deletePurchaseOrder(orderId: number): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const order = this.getPurchaseOrder(orderId);
    if (order.status !== "brouillon" && order.status !== "annulee") {
      throw new Error("Seuls les bons en brouillon ou annules peuvent etre supprimes.");
    }
    const deleteTransaction = this.db.transaction(() => {
      order.files.forEach((file) => this.queueOrderFileRemoval(file.storagePath, file.mimeType));
      this.db.prepare("DELETE FROM purchase_order_files WHERE order_id = ?").run(orderId);
      this.db.prepare("DELETE FROM purchase_order_items WHERE order_id = ?").run(orderId);
      this.db.prepare("DELETE FROM purchase_orders WHERE id = ?").run(orderId);
    });
    deleteTransaction();
    order.files.forEach((file) => this.removeLocalOrderFile(file.storagePath));
    this.logAction(this.getActorUserId(), "delete", "purchase_orders", orderId, `Suppression du bon de commande ${order.reference} (${order.supplier})`);
    return this.listPurchaseOrders();
  }

  /** Goods arrived: each line received becomes a replenishment (stock lot named after the order). */
  receivePurchaseOrder(draft: PurchaseOrderReceiptDraft): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const actor = this.requireAuthenticatedUser();
    const order = this.getPurchaseOrder(draft.orderId);
    const lines = validatePurchaseOrderReceipt(order, draft);
    const userId = this.getActorUserId();
    const now = new Date().toISOString();
    const receiptIndex = order.receiptsCount + 1;
    const lotNumber = receiptLotNumber(order.reference, receiptIndex);

    const receiveTransaction = this.db.transaction(() => {
      lines.forEach((line) => {
        const product = this.db
          .prepare("SELECT id, name, purchase_price, supplier FROM products WHERE id = ?")
          .get(line.item.productId) as { id: number; name: string; purchase_price: number; supplier: string } | undefined;
        if (!product) {
          throw new Error(`${line.item.itemName} n'existe plus dans la liste des produits.`);
        }
        // Only the super admin sets costs; the price typed is for one ordered unit (one pack when ordered by the pack).
        let unitPrice = Number(product.purchase_price);
        if (actor.role === "Super admin" && line.purchasePrice !== undefined) {
          unitPrice = roundMoney(line.purchasePrice / (line.item.packSize && line.item.packSize > 1 ? line.item.packSize : 1));
          if (unitPrice !== Number(product.purchase_price)) {
            this.db.prepare("UPDATE products SET purchase_price = ?, updated_at = ? WHERE id = ?").run(unitPrice, now, product.id);
          }
        }
        this.recordReplenishment(product.id, line.units, unitPrice, order.supplier || product.supplier, userId, lotNumber);
        this.db
          .prepare("UPDATE purchase_order_items SET quantity_received = ? WHERE id = ?")
          .run(roundQuantity(line.item.quantityReceived + line.quantity), line.item.id);
      });

      const receivedNow = new Map(lines.map((line) => [line.item.id, line.quantity]));
      const status = statusAfterReceipt(
        order.items.map((item) => ({ quantity: item.quantity, quantityReceived: item.quantityReceived + (receivedNow.get(item.id) ?? 0) }))
      );
      this.db
        .prepare("UPDATE purchase_orders SET status = ?, receipts_count = ?, received_at = ? WHERE id = ?")
        .run(status, receiptIndex, now, order.id);

      this.logAction(
        userId,
        "update",
        "purchase_orders",
        order.id,
        `Reception ${lotNumber} du bon ${order.reference} (${order.supplier}) : ` +
          lines.map((line) => `${line.item.itemName} ${formatOrderQuantity(line.item, line.quantity)}`).join(", ") +
          (status === "recue" ? " - commande complete" : " - reste a recevoir")
      );
    });
    receiveTransaction();

    return this.listPurchaseOrders();
  }

  /** Prices sent back by the supplier: a record on the order. Costs and stock only change at the reception. */
  savePurchaseOrderQuote(draft: PurchaseOrderQuoteDraft): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const order = this.getPurchaseOrder(draft.orderId);
    const quote = validatePurchaseOrderQuote(order, draft);

    this.db.transaction(() => {
      const updateItem = this.db.prepare("UPDATE purchase_order_items SET quoted_price = ?, quoted_lot_price = ?, quoted_lot_size = ? WHERE id = ?");
      quote.prices
        .filter(
          ({ item, ...line }) =>
            line.quotedPrice !== item.quotedPrice || line.quotedLotPrice !== item.quotedLotPrice || line.quotedLotSize !== item.quotedLotSize
        )
        .forEach((line) => updateItem.run(line.quotedPrice, line.quotedLotPrice, line.quotedLotSize, line.item.id));
      this.db
        .prepare("UPDATE purchase_orders SET quoted_at = ?, quote_note = ?, quote_usd_rate = ? WHERE id = ?")
        .run(quote.quotedAt, quote.note || null, quote.usdRate, order.id);
      this.logAction(
        this.getActorUserId(),
        "update",
        "purchase_orders",
        order.id,
        quote.pricedCount > 0
          ? `Prix du bon ${order.reference} (${order.supplier}) : ${quote.pricedCount}/${order.items.length} article(s), total ${quoteTotalText(quote)}`
          : `Prix retires du bon ${order.reference} (${order.supplier})`
      );
    })();

    return this.listPurchaseOrders();
  }

  /** Keeps the document on this PC and queues it for the cloud, so it works without Internet. */
  addPurchaseOrderFile(draft: PurchaseOrderFileDraft): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const order = this.getPurchaseOrder(draft.orderId);
    assertOrderAcceptsQuote(order);
    const fileName = validateOrderFile(draft);
    const storagePath = buildOrderFileStoragePath(crypto.randomUUID(), draft.mimeType);
    this.storePurchaseOrderFile(storagePath, draft.bytes);

    try {
      this.db.transaction(() => {
        this.db
          .prepare("INSERT INTO purchase_order_files (order_id, file_name, mime_type, size_bytes, storage_path, added_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(order.id, fileName, draft.mimeType, draft.bytes.byteLength, storagePath, new Date().toISOString(), this.getActorUserId());
        this.db
          .prepare("INSERT INTO purchase_order_file_transfers (storage_path, action, mime_type) VALUES (?, 'upload', ?)")
          .run(storagePath, draft.mimeType);
        this.logAction(this.getActorUserId(), "update", "purchase_orders", order.id, `Document "${fileName}" ajoute au bon ${order.reference} (${order.supplier})`);
      })();
    } catch (error) {
      this.removeLocalOrderFile(storagePath);
      throw error;
    }
    return this.listPurchaseOrders();
  }

  deletePurchaseOrderFile(fileId: number): PurchaseOrder[] {
    this.requirePermission("manage_inventory");
    const order = this.listPurchaseOrders().find((entry) => entry.files.some((file) => file.id === fileId));
    const file = order?.files.find((entry) => entry.id === fileId);
    if (!order || !file) {
      throw new Error("Document introuvable. Il a peut-etre ete supprime sur un autre poste.");
    }
    assertOrderAcceptsQuote(order);
    this.db.transaction(() => {
      this.queueOrderFileRemoval(file.storagePath, file.mimeType);
      this.db.prepare("DELETE FROM purchase_order_files WHERE id = ?").run(fileId);
      this.logAction(this.getActorUserId(), "update", "purchase_orders", order.id, `Document "${file.fileName}" supprime du bon ${order.reference} (${order.supplier})`);
    })();
    this.removeLocalOrderFile(file.storagePath);
    return this.listPurchaseOrders();
  }

  /** Removal always goes to the cloud: an interrupted upload may have left the file there. */
  private queueOrderFileRemoval(storagePath: string, mimeType: string) {
    this.db
      .prepare(
        "INSERT INTO purchase_order_file_transfers (storage_path, action, mime_type) VALUES (?, 'delete', ?) ON CONFLICT (storage_path) DO UPDATE SET action = 'delete'"
      )
      .run(storagePath, mimeType);
  }

  private localOrderFilePath(storagePath: string) {
    if (!isOrderFileStoragePath(storagePath)) {
      throw new Error("Nom de document invalide.");
    }
    return path.join(this.orderFilesDir, storagePath);
  }

  private removeLocalOrderFile(storagePath: string) {
    try {
      fs.rmSync(this.localOrderFilePath(storagePath), { force: true });
    } catch (error) {
      // Still open in a viewer: only disk space is lost, the document is no longer listed.
      console.error("Order file not removed", error);
    }
  }

  /** Path of the document on this PC, or null when it has to be downloaded first. */
  getPurchaseOrderFilePath(storagePath: string): string | null {
    this.requirePermission("manage_inventory");
    const filePath = this.localOrderFilePath(storagePath);
    return fs.existsSync(filePath) ? filePath : null;
  }

  readPurchaseOrderFile(storagePath: string): Uint8Array | null {
    const filePath = this.getPurchaseOrderFilePath(storagePath);
    return filePath ? fs.readFileSync(filePath) : null;
  }

  storePurchaseOrderFile(storagePath: string, bytes: Uint8Array) {
    this.requirePermission("manage_inventory");
    const filePath = this.localOrderFilePath(storagePath);
    fs.mkdirSync(this.orderFilesDir, { recursive: true });
    // Written aside then renamed: a power cut never leaves half a document.
    fs.writeFileSync(`${filePath}.tmp`, bytes);
    fs.renameSync(`${filePath}.tmp`, filePath);
  }

  /** Files to send or remove. Empty for the other profiles: the cloud only accepts administrators. */
  listPurchaseOrderFileTransfers(): PurchaseOrderFileTransfer[] {
    if (!canManagePurchaseOrders(this.requireAuthenticatedUser().role)) return [];
    // The order was deleted on another device before its document was sent.
    this.db
      .prepare(
        "DELETE FROM purchase_order_file_transfers WHERE action = 'upload' AND storage_path NOT IN (SELECT storage_path FROM purchase_order_files)"
      )
      .run();
    return (
      this.db.prepare("SELECT storage_path, action, mime_type FROM purchase_order_file_transfers ORDER BY rowid ASC").all() as Array<{
        storage_path: string;
        action: PurchaseOrderFileTransfer["action"];
        mime_type: string;
      }>
    ).map((row) => ({ storagePath: row.storage_path, action: row.action, mimeType: row.mime_type }));
  }

  finishPurchaseOrderFileTransfer(storagePath: string, action: PurchaseOrderFileTransfer["action"]) {
    this.requireAuthenticatedUser();
    // Same action only: the document may have been deleted here while it was being sent.
    this.db.prepare("DELETE FROM purchase_order_file_transfers WHERE storage_path = ? AND action = ?").run(storagePath, action);
  }

  private generatePurchaseOrderReference() {
    const deviceCode = this.getDeviceCode();
    if (!deviceCode) {
      throw new Error(
        "Ce poste n'a pas encore de code (P1, P2...). Le super administrateur doit le definir dans Stock initial > Code poste avant le premier bon de commande."
      );
    }
    const year = new Date().getFullYear();
    const prefix = purchaseOrderReferencePrefix(year, deviceCode);
    const references = (this.db.prepare("SELECT reference FROM purchase_orders WHERE reference LIKE ?").all(`${prefix}%`) as Array<{ reference: string }>).map(
      (row) => row.reference
    );
    return buildPurchaseOrderReference(year, deviceCode, nextPurchaseOrderNumber(references, prefix));
  }

  getInvoiceSeriesInfo(): InvoiceSeriesInfo {
    const sequence = this.getCurrentInvoiceSequence();
    const seriesLabel = this.getInvoiceSeriesLabel(sequence.series_index);
    const yearCode = String(sequence.current_year).slice(-2);
    const nextReference = this.buildInvoiceReference(sequence.current_year, sequence.series_index, sequence.next_number);
    const lastNumber = sequence.next_number > 1 ? sequence.next_number - 1 : null;

    return {
      seriesLabel,
      year: sequence.current_year,
      yearCode,
      nextNumber: sequence.next_number,
      nextReference,
      lastReference:
        lastNumber === null
          ? null
          : this.buildInvoiceReference(sequence.current_year, sequence.series_index, lastNumber),
      deviceCode: this.getDeviceCode(),
    };
  }

  /** Code of this PC in invoice numbers (P1, P2...). Each PC must have its own code. */
  getDeviceCode(): string | null {
    const row = this.db.prepare("SELECT device_code FROM row_sync_state WHERE id = 1").get() as
      | { device_code: string | null }
      | undefined;
    return row?.device_code?.trim() || null;
  }

  setDeviceCode(code: string): InvoiceSeriesInfo {
    this.requireSuperAdminAccess("Seul le super administrateur peut definir le code de ce poste.");
    const normalized = code.trim().toUpperCase();

    if (!/^P[1-9][0-9]?$/.test(normalized)) {
      throw new Error("Le code poste doit etre P suivi d'un numero entre 1 et 99 (exemple : P1, P2).");
    }

    const previous = this.getDeviceCode();
    this.db
      .prepare("UPDATE row_sync_state SET device_code = ?, updated_at = ? WHERE id = 1")
      .run(normalized, new Date().toISOString());
    this.logAction(
      this.getActorUserId(),
      "update",
      "invoice_sequence_settings",
      1,
      previous ? `Code poste change de ${previous} a ${normalized}` : `Code poste defini : ${normalized}`
    );

    return this.getInvoiceSeriesInfo();
  }

  resetInventoryCycle() {
    this.requireSuperAdminAccess("Seul le super administrateur peut reinitialiser l'inventaire et demarrer un nouveau cycle.");
    const now = new Date().toISOString();
    const actorUserId = this.getActorUserId();
    const lastCycle = this.db
      .prepare("SELECT id, label, started_at FROM inventory_cycles ORDER BY started_at DESC, id DESC LIMIT 1")
      .get() as InventoryCycleRow | undefined;
    // Cycle number from its label ("Cycle 3"): local ids differ between PCs once cycles are synced.
    const lastCycleNumber = Number(/(\d+)\s*$/.exec(lastCycle?.label ?? "")?.[1] ?? lastCycle?.id ?? 0);
    const nextCycleNumber = lastCycleNumber + 1;
    // A new cycle deletes the sales: never lose what clients still owe.
    const openDebts = this.listSales().filter((sale) => sale.balanceDue > 0);
    if (openDebts.length > 0) {
      const total = roundMoney(openDebts.reduce((sum, sale) => sum + sale.balanceDue, 0));
      throw new Error(
        `Impossible de demarrer un nouveau cycle : ${openDebts.length} dette(s) client ne sont pas soldees (${total} FC). Encaissez-les d'abord dans l'onglet Dettes.`
      );
    }
    const resetTransaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM sale_items").run();
      this.db.prepare("DELETE FROM sale_service_items").run();
      this.db.prepare("DELETE FROM stock_movements").run();
      this.db.prepare("DELETE FROM sales").run();
      this.db.prepare("DELETE FROM replenishments").run();
      this.db.prepare("DELETE FROM initial_stocks").run();
      this.db.prepare("INSERT INTO inventory_cycles (label, started_at, user_id) VALUES (?, ?, ?)").run(
        `Cycle ${nextCycleNumber}`,
        now,
        actorUserId
      );
    });

    resetTransaction();

    this.logAction(
      actorUserId,
      "update",
      "inventory_cycles",
      nextCycleNumber,
      "Reinitialisation du cycle de stock apres inventaire"
    );
  }

  getSyncStatus(): SyncStatus {
    this.ensureSyncSettings();
    const row = this.db
      .prepare("SELECT last_synced_at FROM sync_settings WHERE id = 1")
      .get() as { last_synced_at: string | null } | undefined;
    const pendingChanges = this.getPendingSyncOverview().buckets.reduce((total, bucket) => total + bucket.count, 0);

    return {
      available: true,
      online: true,
      lastSyncedAt: row?.last_synced_at ?? null,
      pendingChanges,
    };
  }

  /** Rows created, changed or deleted on this PC and not sent to the cloud yet. */
  getPendingSyncOverview(): SyncPendingOverview {
    const sessionUser = this.sessionUserId ? this.getUserRowById(this.sessionUserId) : undefined;
    const buckets: SyncConflictBucket[] = countLocalChanges(this.db, { includeUsers: sessionUser?.role === "Super admin" });
    if (sessionUser?.role === "Super admin") {
      const marks = this.listDocumentMarksToSend().length;
      if (marks > 0) buckets.push({ key: "document_marks", label: "document_marks", count: marks });
    }
    if (canManagePurchaseOrders(sessionUser?.role)) {
      const files = this.listPurchaseOrderFileTransfers().length;
      if (files > 0) buckets.push({ key: "purchase_order_files", label: "purchase_order_files", count: files });
    }
    return { buckets, latestChangedAt: null };
  }

  // --- Row-level sync (exchange with the sync engine) ---

  rowSyncGetState() {
    this.requireAuthenticatedUser();
    return { ...getRowSyncDeviceState(this.db), deviceLabel: this.getSourceDeviceLabel() };
  }

  rowSyncCollect(): RowSyncLocalChanges {
    const actor = this.requireAuthenticatedUser();
    return collectLocalChanges(this.db, {
      includeUsers: actor.role === "Super admin",
      deviceLabel: this.getSourceDeviceLabel(),
    });
  }

  rowSyncApply(changes: RowSyncPulledChanges): RowSyncApplyResult {
    this.requireAuthenticatedUser();
    return applyRemoteChanges(this.db, changes, { deviceCode: this.getDeviceCode(), sessionUserId: this.sessionUserId });
  }

  rowSyncMarkPushed(pushed: Record<string, RowSyncPushedRow[]>, tombstoneIds: number[]) {
    this.requireAuthenticatedUser();
    markChangesPushed(this.db, pushed, tombstoneIds);
  }

  rowSyncFinish(syncedAt: string) {
    this.ensureSyncSettings();
    this.db
      .prepare("UPDATE sync_settings SET last_synced_at = ?, updated_at = ? WHERE id = 1")
      .run(syncedAt, new Date().toISOString());
    return this.getSyncStatus();
  }

  /**
   * Sync passwords never leave this machine, except the ones a Super admin needs to create
   * cloud accounts for users not yet linked to Supabase (includeSyncSecrets, cloud sync only).
   * Backups never contain them.
   */
  exportSyncSnapshot(options: { includeSyncSecrets?: boolean } = {}): SyncSnapshot {
    const sessionUser = this.sessionUserId ? this.getUserRowById(this.sessionUserId) : undefined;
    const canExportSecrets = Boolean(options.includeSyncSecrets) && sessionUser?.role === "Super admin";
    const userRows = this.db
      .prepare("SELECT id, auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at FROM users ORDER BY id ASC")
      .all() as Array<Record<string, unknown>>;

    return {
      users: userRows.map((row) => ({
        ...row,
        auth_sync_password:
          canExportSecrets && !row.auth_user_id ? this.decryptSyncSecret(row.auth_sync_password as string | null) : null,
      })),
      products: this.db.prepare("SELECT id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier, created_at, updated_at, pack_label, pack_size, pack_price FROM products ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      clients: this.db.prepare("SELECT id, name, phone, address, email, created_at FROM clients ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      expenses: this.db.prepare("SELECT id, detail, nature, amount, expense_date, user_id, approved_by, purpose FROM expenses ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      services: this.db.prepare("SELECT id, name, category, unit_price, description, active, created_at, updated_at FROM services ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      cybercafeTariffs: this.db.prepare("SELECT id, name, unit_price, active, created_at, updated_at FROM cybercafe_tariffs ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      initialStocks: this.db.prepare("SELECT id, product_id, quantity, purchase_price, stock_date, cycle_id, NULL as user_id, note FROM initial_stocks ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      replenishments: this.db.prepare("SELECT id, product_id, quantity, purchase_price, supplier, lot_number, transport_total, replenished_at, cycle_id, NULL as user_id, note FROM replenishments ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      sales: this.db.prepare("SELECT id, reference, client_id, sold_at, total_amount, payment_method, cycle_id, NULL as user_id, amount_paid, due_date FROM sales ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      debtPayments: this.db.prepare("SELECT id, sale_id, amount, paid_at, payment_method, note, NULL as user_id FROM debt_payments ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      saleCancellations: this.db.prepare("SELECT id, sale_id, reason, cancelled_at, cancelled_by FROM sale_cancellations ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      purchaseOrders: this.db.prepare("SELECT id, reference, supplier, status, note, created_at, sent_at, received_at, receipts_count, quoted_at, quote_note, quote_usd_rate, NULL as user_id FROM purchase_orders ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      purchaseOrderItems: this.db.prepare("SELECT id, order_id, product_id, item_name, unit, pack_label, pack_size, quantity, quantity_received, note, quoted_price, quoted_lot_price, quoted_lot_size FROM purchase_order_items ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      purchaseOrderFiles: this.db.prepare("SELECT id, order_id, file_name, mime_type, size_bytes, storage_path, added_at, NULL as user_id FROM purchase_order_files ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      clientDocumentProfiles: this.db.prepare("SELECT id, client_key, client_name, rccm, id_nat, impot, phone, updated_at FROM client_document_profiles ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      proformas: this.db.prepare("SELECT id, reference, client_name, client_phone, valid_until, note, created_at, currency, exchange_rate, NULL as user_id FROM proformas ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      proformaItems: this.db.prepare("SELECT id, proforma_id, product_id, service_id, item_name, unit, pack_label, pack_size, quantity, unit_price, client_code FROM proforma_items ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      saleItems: this.db.prepare("SELECT id, sale_id, product_id, quantity, unit_price, line_total, pack_label, pack_count, pack_size FROM sale_items ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      saleServiceItems: this.db.prepare("SELECT id, sale_id, service_id, quantity, unit_price, line_total FROM sale_service_items ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      cybercafeSales: this.db.prepare("SELECT id, tariff_id, quantity, unit_price, total_amount, sold_at, payment_method, note, user_id FROM cybercafe_sales ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      mikhmonSales: this.db.prepare("SELECT id, sold_at, username, profile, comment, amount, source_key, source_file, imported_at, user_id FROM mikhmon_sales ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      stockMovements: this.db.prepare("SELECT id, product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, NULL as user_id FROM stock_movements ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      auditLogs: this.db.prepare("SELECT id, NULL as user_id, action, target_table, target_id, details, actor_name, actor_username, source_device, source_platform, created_at FROM audit_logs ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      invoiceSequences: this.db.prepare("SELECT id, current_year, series_index, next_number, updated_at FROM invoice_sequence_settings ORDER BY id ASC").all() as Array<Record<string, unknown>>,
      inventoryCycles: this.db.prepare("SELECT id, label, started_at, NULL as user_id FROM inventory_cycles ORDER BY id ASC").all() as Array<Record<string, unknown>>,
    };
  }

  importSyncSnapshot(snapshot: SyncSnapshot) {
    this.ensureSyncSettings();

    // Snapshots (backups, cloud data) carry no sync password: keep the ones already stored on this machine.
    const existingSecrets = this.db
      .prepare("SELECT auth_user_id, username, email, auth_sync_password FROM users WHERE auth_sync_password IS NOT NULL")
      .all() as Array<{ auth_user_id: string | null; username: string; email: string | null; auth_sync_password: string }>;
    const findExistingSecret = (row: Record<string, unknown>) => {
      const authUserId = typeof row.auth_user_id === "string" ? row.auth_user_id : "";
      const email = typeof row.email === "string" ? row.email.toLowerCase() : "";
      const username = typeof row.username === "string" ? row.username.toLowerCase() : "";
      const match =
        (authUserId && existingSecrets.find((entry) => entry.auth_user_id === authUserId)) ||
        (email && existingSecrets.find((entry) => entry.email?.toLowerCase() === email)) ||
        (username && existingSecrets.find((entry) => entry.username.toLowerCase() === username));
      return match ? match.auth_sync_password : null;
    };
    const usersToInsert = (snapshot.users ?? []).map((row) => ({
      ...row,
      auth_sync_password:
        this.encryptSyncSecret(row.auth_sync_password as string | null | undefined) ?? findExistingSecret(row),
    }));

    const replaceTransaction = this.db.transaction(() => {
      this.db.prepare("DELETE FROM proforma_items").run();
      this.db.prepare("DELETE FROM client_document_profiles").run();
      this.db.prepare("DELETE FROM proformas").run();
      this.db.prepare("DELETE FROM purchase_order_files").run();
      this.db.prepare("DELETE FROM purchase_order_items").run();
      this.db.prepare("DELETE FROM purchase_orders").run();
      this.db.prepare("DELETE FROM debt_payments").run();
      this.db.prepare("DELETE FROM sale_cancellations").run();
      this.db.prepare("DELETE FROM sale_items").run();
      this.db.prepare("DELETE FROM sale_service_items").run();
      this.db.prepare("DELETE FROM cybercafe_sales").run();
      this.db.prepare("DELETE FROM mikhmon_sales").run();
      this.db.prepare("DELETE FROM stock_movements").run();
      this.db.prepare("DELETE FROM sales").run();
      this.db.prepare("DELETE FROM replenishments").run();
      this.db.prepare("DELETE FROM initial_stocks").run();
      this.db.prepare("DELETE FROM audit_logs").run();
      this.db.prepare("DELETE FROM expenses").run();
      this.db.prepare("DELETE FROM services").run();
      this.db.prepare("DELETE FROM cybercafe_tariffs").run();
      this.db.prepare("DELETE FROM users").run();
      this.db.prepare("DELETE FROM clients").run();
      this.db.prepare("DELETE FROM products").run();
      this.db.prepare("DELETE FROM inventory_cycles").run();
      this.db.prepare("DELETE FROM invoice_sequence_settings").run();

      const insertUsers = this.db.prepare(`
        INSERT INTO users (id, auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at)
        VALUES (@id, @auth_user_id, @full_name, @username, @email, @password_hash, @auth_sync_password, @role, @active, @created_at, @last_login_at)
      `);
      const insertProducts = this.db.prepare(`
        INSERT INTO products (id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier, created_at, updated_at, pack_label, pack_size, pack_price)
        VALUES (@id, @code, @name, @category, @purchase_price, @selling_price, @unit, @alert_threshold, @supplier, @created_at, @updated_at, @pack_label, @pack_size, @pack_price)
      `);
      const insertClients = this.db.prepare(`
        INSERT INTO clients (id, name, phone, address, email, created_at)
        VALUES (@id, @name, @phone, @address, @email, @created_at)
      `);
      const insertExpenses = this.db.prepare(`
        INSERT INTO expenses (id, detail, nature, amount, expense_date, user_id, approved_by, purpose)
        VALUES (@id, @detail, @nature, @amount, @expense_date, @user_id, @approved_by, @purpose)
      `);
      const insertServices = this.db.prepare(`
        INSERT INTO services (id, name, category, unit_price, description, active, created_at, updated_at)
        VALUES (@id, @name, @category, @unit_price, @description, @active, @created_at, @updated_at)
      `);
      const insertCybercafeTariffs = this.db.prepare(`
        INSERT INTO cybercafe_tariffs (id, name, unit_price, active, created_at, updated_at)
        VALUES (@id, @name, @unit_price, @active, @created_at, @updated_at)
      `);
      const insertInitialStocks = this.db.prepare(`
        INSERT INTO initial_stocks (id, product_id, quantity, purchase_price, stock_date, cycle_id, user_id, note)
        VALUES (@id, @product_id, @quantity, @purchase_price, @stock_date, @cycle_id, @user_id, @note)
      `);
      const insertReplenishments = this.db.prepare(`
        INSERT INTO replenishments (id, product_id, quantity, purchase_price, supplier, lot_number, transport_total, replenished_at, cycle_id, user_id, note)
        VALUES (@id, @product_id, @quantity, @purchase_price, @supplier, @lot_number, @transport_total, @replenished_at, @cycle_id, @user_id, @note)
      `);
      const insertSales = this.db.prepare(`
        INSERT INTO sales (id, reference, client_id, sold_at, total_amount, payment_method, cycle_id, user_id, amount_paid, due_date)
        VALUES (@id, @reference, @client_id, @sold_at, @total_amount, @payment_method, @cycle_id, @user_id, @amount_paid, @due_date)
      `);
      const insertDebtPayments = this.db.prepare(`
        INSERT INTO debt_payments (id, sale_id, amount, paid_at, payment_method, note, user_id)
        VALUES (@id, @sale_id, @amount, @paid_at, @payment_method, @note, @user_id)
      `);
      const insertSaleCancellations = this.db.prepare(`
        INSERT INTO sale_cancellations (id, sale_id, reason, cancelled_at, cancelled_by)
        VALUES (@id, @sale_id, @reason, @cancelled_at, @cancelled_by)
      `);
      const insertPurchaseOrders = this.db.prepare(`
        INSERT INTO purchase_orders (id, reference, supplier, status, note, created_at, sent_at, received_at, receipts_count, quoted_at, quote_note, quote_usd_rate, user_id)
        VALUES (@id, @reference, @supplier, @status, @note, @created_at, @sent_at, @received_at, @receipts_count, @quoted_at, @quote_note, @quote_usd_rate, @user_id)
      `);
      const insertClientDocumentProfiles = this.db.prepare(`
        INSERT INTO client_document_profiles (id, client_key, client_name, rccm, id_nat, impot, phone, updated_at)
        VALUES (@id, @client_key, @client_name, @rccm, @id_nat, @impot, @phone, @updated_at)
      `);
      const insertProformas = this.db.prepare(`
        INSERT INTO proformas (id, reference, client_name, client_phone, valid_until, note, created_at, user_id, currency, exchange_rate)
        VALUES (@id, @reference, @client_name, @client_phone, @valid_until, @note, @created_at, @user_id, COALESCE(@currency, 'CDF'), @exchange_rate)
      `);
      const insertProformaItems = this.db.prepare(`
        INSERT INTO proforma_items (id, proforma_id, product_id, service_id, item_name, unit, pack_label, pack_size, quantity, unit_price, client_code)
        VALUES (@id, @proforma_id, @product_id, @service_id, @item_name, @unit, @pack_label, @pack_size, @quantity, @unit_price, @client_code)
      `);
      const insertPurchaseOrderFiles = this.db.prepare(`
        INSERT INTO purchase_order_files (id, order_id, file_name, mime_type, size_bytes, storage_path, added_at, user_id)
        VALUES (@id, @order_id, @file_name, @mime_type, @size_bytes, @storage_path, @added_at, @user_id)
      `);
      const insertPurchaseOrderItems = this.db.prepare(`
        INSERT INTO purchase_order_items (id, order_id, product_id, item_name, unit, pack_label, pack_size, quantity, quantity_received, note, quoted_price, quoted_lot_price, quoted_lot_size)
        VALUES (@id, @order_id, @product_id, @item_name, @unit, @pack_label, @pack_size, @quantity, @quantity_received, @note, @quoted_price, @quoted_lot_price, @quoted_lot_size)
      `);
      const insertSaleItems = this.db.prepare(`
        INSERT INTO sale_items (id, sale_id, product_id, quantity, unit_price, line_total, pack_label, pack_count, pack_size)
        VALUES (@id, @sale_id, @product_id, @quantity, @unit_price, @line_total, @pack_label, @pack_count, @pack_size)
      `);
      const insertSaleServiceItems = this.db.prepare(`
        INSERT INTO sale_service_items (id, sale_id, service_id, quantity, unit_price, line_total)
        VALUES (@id, @sale_id, @service_id, @quantity, @unit_price, @line_total)
      `);
      const insertCybercafeSales = this.db.prepare(`
        INSERT INTO cybercafe_sales (id, tariff_id, quantity, unit_price, total_amount, sold_at, payment_method, note, user_id)
        VALUES (@id, @tariff_id, @quantity, @unit_price, @total_amount, @sold_at, @payment_method, @note, @user_id)
      `);
      const insertMikhmonSales = this.db.prepare(`
        INSERT INTO mikhmon_sales (id, sold_at, username, profile, comment, amount, source_key, source_file, imported_at, user_id)
        VALUES (@id, @sold_at, @username, @profile, @comment, @amount, @source_key, @source_file, @imported_at, @user_id)
      `);
      const insertStockMovements = this.db.prepare(`
        INSERT INTO stock_movements (id, product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id)
        VALUES (@id, @product_id, @movement_type, @quantity, @source_table, @source_id, @movement_date, @cycle_id, @user_id)
      `);
      const insertAuditLogs = this.db.prepare(`
        INSERT INTO audit_logs (id, user_id, action, target_table, target_id, details, actor_name, actor_username, source_device, source_platform, created_at, synced_at)
        VALUES (@id, @user_id, @action, @target_table, @target_id, @details, @actor_name, @actor_username, @source_device, @source_platform, @created_at, @synced_at)
      `);
      const insertInvoiceSequences = this.db.prepare(`
        INSERT INTO invoice_sequence_settings (id, current_year, series_index, next_number, updated_at)
        VALUES (@id, @current_year, @series_index, @next_number, @updated_at)
      `);
      const insertInventoryCycles = this.db.prepare(`
        INSERT INTO inventory_cycles (id, label, started_at, user_id)
        VALUES (@id, @label, @started_at, @user_id)
      `);

      usersToInsert.forEach((row) => insertUsers.run(toSqliteParams(insertUsers, row)));
      (snapshot.products ?? []).forEach((row) => insertProducts.run(toSqliteParams(insertProducts, row)));
      (snapshot.clients ?? []).forEach((row) => insertClients.run(toSqliteParams(insertClients, row)));
      (snapshot.expenses ?? []).forEach((row) => insertExpenses.run(toSqliteParams(insertExpenses, row)));
      (snapshot.services ?? []).forEach((row) => insertServices.run(toSqliteParams(insertServices, row)));
      (snapshot.cybercafeTariffs ?? []).forEach((row) => insertCybercafeTariffs.run(toSqliteParams(insertCybercafeTariffs, row)));
      (snapshot.inventoryCycles ?? []).forEach((row) => insertInventoryCycles.run(toSqliteParams(insertInventoryCycles, row)));
      (snapshot.invoiceSequences ?? []).forEach((row) => insertInvoiceSequences.run(toSqliteParams(insertInvoiceSequences, row)));
      (snapshot.initialStocks ?? []).forEach((row) => insertInitialStocks.run(toSqliteParams(insertInitialStocks, row)));
      (snapshot.replenishments ?? []).forEach((row) => insertReplenishments.run(toSqliteParams(insertReplenishments, row)));
      (snapshot.sales ?? []).forEach((row) => insertSales.run(toSqliteParams(insertSales, row)));
      (snapshot.debtPayments ?? []).forEach((row) => insertDebtPayments.run(toSqliteParams(insertDebtPayments, row)));
      (snapshot.saleCancellations ?? []).forEach((row) => insertSaleCancellations.run(toSqliteParams(insertSaleCancellations, row)));
      (snapshot.saleItems ?? []).forEach((row) => insertSaleItems.run(toSqliteParams(insertSaleItems, row)));
      (snapshot.saleServiceItems ?? []).forEach((row) => insertSaleServiceItems.run(toSqliteParams(insertSaleServiceItems, row)));
      (snapshot.cybercafeSales ?? []).forEach((row) => insertCybercafeSales.run(toSqliteParams(insertCybercafeSales, row)));
      (snapshot.mikhmonSales ?? []).forEach((row) => insertMikhmonSales.run(toSqliteParams(insertMikhmonSales, row)));
      (snapshot.stockMovements ?? []).forEach((row) => insertStockMovements.run(toSqliteParams(insertStockMovements, row)));
      (snapshot.purchaseOrders ?? []).forEach((row) => insertPurchaseOrders.run(toSqliteParams(insertPurchaseOrders, row)));
      (snapshot.purchaseOrderItems ?? []).forEach((row) => insertPurchaseOrderItems.run(toSqliteParams(insertPurchaseOrderItems, row)));
      (snapshot.clientDocumentProfiles ?? []).forEach((row) => insertClientDocumentProfiles.run(toSqliteParams(insertClientDocumentProfiles, row)));
      (snapshot.proformas ?? []).forEach((row) => insertProformas.run(toSqliteParams(insertProformas, row)));
      (snapshot.proformaItems ?? []).forEach((row) => insertProformaItems.run(toSqliteParams(insertProformaItems, row)));
      (snapshot.purchaseOrderFiles ?? []).forEach((row) => insertPurchaseOrderFiles.run(toSqliteParams(insertPurchaseOrderFiles, row)));
      const importedAt = new Date().toISOString();
      (snapshot.auditLogs ?? []).forEach((row) => insertAuditLogs.run(toSqliteParams(insertAuditLogs, { ...row, synced_at: importedAt })));
    });

    // Old full-replace sync: replacing every row must not be recorded as local deletions.
    withRemoteChangesApplied(this.db, replaceTransaction);
  }

  markSyncComplete(syncedAt?: string) {
    this.ensureSyncSettings();
    const timestamp = syncedAt ?? new Date().toISOString();
    this.db.prepare("UPDATE audit_logs SET synced_at = ? WHERE synced_at IS NULL").run(timestamp);
    this.db
      .prepare("UPDATE sync_settings SET last_synced_at = ?, updated_at = ? WHERE id = 1")
      .run(timestamp, new Date().toISOString());
  }

  markSyncBucketsComplete(targetTables: string[], syncedAt?: string) {
    this.ensureSyncSettings();
    const timestamp = syncedAt ?? new Date().toISOString();
    const normalizedTables = [...new Set(targetTables.map((table) => table.trim()).filter(Boolean))];

    if (normalizedTables.length > 0) {
      const placeholders = normalizedTables.map(() => "?").join(", ");
      this.db
        .prepare(`UPDATE audit_logs SET synced_at = ? WHERE synced_at IS NULL AND target_table IN (${placeholders})`)
        .run(timestamp, ...normalizedTables);
    }

    this.db
      .prepare("UPDATE sync_settings SET last_synced_at = ?, updated_at = ? WHERE id = 1")
      .run(timestamp, new Date().toISOString());
  }

  getBackupIdentity() {
    const { deviceCode, deviceId } = getRowSyncDeviceState(this.db);
    return { deviceCode, deviceId };
  }

  exportFullBackup(): FullBackup {
    return exportFullBackup(this.db);
  }

  /** The person logs in again afterwards: the accounts are those of the backup. */
  restoreFullBackup(backup: FullBackup) {
    this.requireRestoreAccess();
    restoreFullBackup(this.db, backup);
    this.sessionUserId = null;
  }

  /** Manual backups: super admin and administrators (automatic backups at startup need no user). */
  requireBackupAccess() {
    const actor = this.requireAuthenticatedUser();
    if (actor.role !== "Super admin" && actor.role !== "Administrateur") {
      throw new Error("Seuls le super administrateur et les administrateurs peuvent sauvegarder les donnees.");
    }
  }

  /** Restoring replaces every piece of data on this PC: super admin only. */
  requireRestoreAccess(message = "Seul le super administrateur peut restaurer une sauvegarde.") {
    this.requireSuperAdminAccess(message);
  }

  private requireSuperAdminAccess(message = "Seul le super administrateur peut effectuer cette action.") {
    const actor = this.requireAuthenticatedUser();
    if (actor.role !== "Super admin") {
      throw new Error(message);
    }
    return actor;
  }

  advanceInvoiceSeries(): InvoiceSeriesInfo {
    this.requireSuperAdminAccess("Seul le super administrateur peut demarrer une nouvelle serie de factures.");
    const sequence = this.getCurrentInvoiceSequence();
    const now = new Date().toISOString();

    this.db
      .prepare(`
        UPDATE invoice_sequence_settings
        SET series_index = ?, next_number = 1, updated_at = ?
        WHERE id = 1
      `)
      .run(sequence.series_index + 1, now);

    const nextInfo = this.getInvoiceSeriesInfo();
    this.logAction(
      this.getActorUserId(),
      "update",
      "invoice_sequence_settings",
      1,
      `Nouvelle serie de facturation ${nextInfo.seriesLabel}${nextInfo.yearCode}`
    );

    return nextInfo;
  }

  createSale(draft: SaleDraft): SaleRecord[] {
    this.requirePermission("manage_sales");
    if (draft.items.length === 0 && draft.serviceItems.length === 0) {
      throw new Error("Ajoutez au moins un produit ou un service a la facture.");
    }

    const now = new Date().toISOString();
    const soldAt = resolveSaleDate(draft.soldOn);
    const userId = this.getActorUserId();
    const cycleId = this.getCurrentInventoryCycleId();
    const normalizedItems = mergeSaleLines(draft.items);
    const normalizedServiceItems = this.mergeSaleServiceItems(draft.serviceItems);
    let totalAmount = 0;

    const productQuery = this.db.prepare(`
      SELECT
        p.id,
        p.name,
        p.selling_price,
        p.pack_label,
        p.pack_size,
        p.pack_price,
        COALESCE(csv.current_stock, 0) AS quantity
      FROM products p
      LEFT JOIN current_stock_view csv ON csv.product_id = p.id
      WHERE p.id = ?
    `);
    type SaleProduct = {
      id: number;
      name: string;
      selling_price: number;
      pack_label: string | null;
      pack_size: number | null;
      pack_price: number | null;
      quantity: number;
    };
    const productsById = new Map<number, SaleProduct>();
    normalizedItems.forEach((item) => {
      const product = productQuery.get(item.productId) as SaleProduct | undefined;
      if (!product) {
        throw new Error("Un produit de la facture est introuvable.");
      }
      productsById.set(product.id, product);
    });

    // Stock is counted in units: a ream of 100 sheets takes 100 sheets.
    const unitsRequested = unitsRequestedByProduct(normalizedItems, (productId) => productsById.get(productId)?.pack_size);
    unitsRequested.forEach((units, productId) => {
      const product = productsById.get(productId) as SaleProduct;
      if (product.quantity < units) {
        throw new Error(`Stock insuffisant pour ${product.name} : demande ${units}, disponible ${product.quantity}.`);
      }
    });

    const resolvedItems = normalizedItems.map((item) => {
      const product = productsById.get(item.productId) as SaleProduct;
      const line = resolveSaleLine(
        {
          name: product.name,
          sellingPrice: product.selling_price,
          packLabel: product.pack_label,
          packSize: product.pack_size,
          packPrice: product.pack_price,
        },
        item
      );
      totalAmount += line.lineTotal;

      return {
        productId: product.id,
        productName: product.name,
        quantity: line.units,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        packLabel: line.packLabel,
        packCount: line.packCount,
        packSize: line.packSize,
      };
    });

    const serviceQuery = this.db.prepare(`
      SELECT id, name, category, unit_price, active
      FROM services
      WHERE id = ?
    `);

    const resolvedServiceItems = normalizedServiceItems.map((item) => {
      const service = serviceQuery.get(item.serviceId) as
        | { id: number; name: string; category: string; unit_price: number; active: number }
        | undefined;

      if (!service) {
        throw new Error("Un service de la facture est introuvable.");
      }

      if (!Boolean(service.active)) {
        throw new Error(`Le service ${service.name} est inactif.`);
      }

      if (item.quantity <= 0) {
        throw new Error(`La quantite doit etre superieure a zero pour ${service.name}.`);
      }

      const lineTotal = service.unit_price * item.quantity;
      totalAmount += lineTotal;

      return {
        serviceId: service.id,
        serviceName: service.name,
        category: service.category,
        quantity: item.quantity,
        unitPrice: service.unit_price,
        lineTotal,
      };
    });

    const insertSaleItem = this.db.prepare(`
      INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, line_total, pack_label, pack_count, pack_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSaleServiceItem = this.db.prepare(`
      INSERT INTO sale_service_items (sale_id, service_id, quantity, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertMovement = this.db.prepare(`
      INSERT INTO stock_movements (product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id)
      VALUES (?, 'vente', ?, 'sales', ?, ?, ?, ?)
    `);

    const clientName = normalizeSaleClientName(draft.clientName);
    let credit: CreditTerms | null = null;
    if (isCreditPaymentMethod(draft.paymentMethod)) {
      if (!canSellOnCredit(userId ? this.getUserRowById(userId)?.role : null)) {
        throw new Error("Seuls les administrateurs peuvent vendre a credit.");
      }
      credit = validateCreditTerms(
        { clientName, clientPhone: draft.clientPhone, amountPaid: draft.creditAmountPaid, dueDate: draft.dueDate },
        totalAmount,
        toLocalDay()
      );
    }

    const createSaleTransaction = this.db.transaction(() => {
      const clientId = draft.clientName !== undefined ? this.findOrCreateSaleClient(clientName, now) : draft.clientId;
      if (credit && clientId) {
        // Keep the client's phone to call them about the debt.
        this.db.prepare("UPDATE clients SET phone = ? WHERE id = ? AND COALESCE(phone, '') <> ?").run(credit.phone, clientId, credit.phone);
      }
      const reference = this.generateSaleReference();
      const saleResult = this.db
        .prepare(`
          INSERT INTO sales (reference, client_id, sold_at, total_amount, payment_method, cycle_id, user_id, amount_paid, due_date)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(reference, clientId, soldAt, totalAmount, draft.paymentMethod, cycleId, userId, credit?.amountPaid ?? null, credit?.dueDate ?? null);

      const saleId = Number(saleResult.lastInsertRowid);

      resolvedItems.forEach((item) => {
        insertSaleItem.run(saleId, item.productId, item.quantity, item.unitPrice, item.lineTotal, item.packLabel, item.packCount, item.packSize);
        insertMovement.run(item.productId, -item.quantity, saleId, soldAt, cycleId, userId);
      });

      resolvedServiceItems.forEach((item) => {
        insertSaleServiceItem.run(saleId, item.serviceId, item.quantity, item.unitPrice, item.lineTotal);
      });

      this.logAction(
        userId,
        "create",
        "sales",
        saleId,
        `Vente ${reference} avec ${resolvedItems.length + resolvedServiceItems.length} ligne(s)` +
          (credit
            ? ` - a credit pour ${clientName} : acompte ${credit.amountPaid} FC, reste ${roundMoney(totalAmount - credit.amountPaid)} FC, a payer avant le ${credit.dueDate}`
            : "")
      );

      return { saleId, reference };
    });

    createSaleTransaction();

    return this.listSales();
  }

  /** Finds the client by name (ignoring case and extra spaces) or creates it. No name means a walk-in customer. */
  private findOrCreateSaleClient(name: string, now: string): number | null {
    if (!name) {
      return null;
    }

    const existing = this.db
      .prepare("SELECT id FROM clients WHERE LOWER(TRIM(name)) = LOWER(?) ORDER BY id ASC LIMIT 1")
      .get(name) as { id: number } | undefined;
    if (existing) {
      return existing.id;
    }

    const result = this.db.prepare("INSERT INTO clients (name, created_at) VALUES (?, ?)").run(name, now);
    return Number(result.lastInsertRowid);
  }

  getSupplyHistory(): SupplyHistoryItem[] {
    const rows = this.db
      .prepare(`
        SELECT
          r.id,
          COALESCE(rp.replenished_at, r.movement_date) AS date,
          p.name AS product,
          ABS(r.quantity) AS quantity,
          p.supplier,
          p.purchase_price,
          p.selling_price,
          ABS(r.quantity) * p.purchase_price AS amount,
          rp.lot_number,
          rp.transport_total,
          r.movement_type
        FROM stock_movements r
        INNER JOIN products p ON p.id = r.product_id
        LEFT JOIN replenishments rp ON rp.id = r.source_id AND r.source_table = 'replenishments'
        WHERE r.movement_type = 'reapprovisionnement'
          AND r.cycle_id = ?
        ORDER BY r.id DESC
      `)
      .all(this.getCurrentInventoryCycleId()) as SupplyHistoryRow[];

    return rows.map((row) => ({
      id: row.id,
      date: this.formatDate(row.date),
      product: row.product,
      quantity: row.quantity,
      supplier: row.supplier,
      purchasePrice: row.purchase_price,
      sellingPrice: row.selling_price,
      amount: row.amount,
      lotNumber: row.lot_number ?? undefined,
      transportTotal: row.transport_total ?? undefined,
      movementType: row.movement_type,
    }));
  }

  getActivityHistory(): ActivityHistoryItem[] {
    const rows = this.db
      .prepare(`
        SELECT
          a.id,
          a.action,
          a.target_table,
          a.target_id,
          a.details,
          a.actor_name,
          a.actor_username,
          a.source_device,
          a.source_platform,
          a.created_at,
          u.full_name AS user_name
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.user_id
        ORDER BY datetime(a.created_at) DESC, a.id DESC
        LIMIT 300
      `)
      .all() as AuditLogRow[];

    return rows.map((row) => ({
      id: row.id,
      date: this.formatDateTime(row.created_at),
      timestamp: row.created_at,
      action: this.formatActionLabel(row.action),
      target: this.formatTargetLabel(row.target_table, row.target_id),
      details: row.details ?? "",
      user: this.formatAuditActorLabel(row),
      offline: isOfflineAuditPlatform(row.source_platform),
    }));
  }

  /** Set by the screen after each sync attempt: Wi-Fi can be up while the Internet is down. */
  setInternetReachable(reachable: boolean) {
    this.internetReachable = reachable;
  }

  private isOffline() {
    return !this.internetReachable || !net.isOnline();
  }

  importReplenishmentRows(
    rows: Array<{
      productCode: string;
      productName: string;
      quantity: number;
      purchasePrice: number;
      sellingPrice: number;
      supplier: string;
      lotNumber?: string;
      transportTotal?: number;
    }>
  ) {
    this.requirePermission("manage_inventory");
    const actorUserId = this.getActorUserId();
    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const [index, row] of rows.entries()) {
      const lineNumber = index + 2;
      const productCode = row.productCode.trim();
      const productName = row.productName.trim();
      const quantity = Number(row.quantity);

      if (!productCode && !productName) {
        skipped += 1;
        errors.push(`Ligne ${lineNumber}: code produit ou nom produit requis.`);
        continue;
      }

      if (!Number.isFinite(quantity) || quantity <= 0) {
        skipped += 1;
        errors.push(`Ligne ${lineNumber}: quantite invalide.`);
        continue;
      }

      const product = productCode
        ? ((this.db
            .prepare(
              "SELECT id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier FROM products WHERE LOWER(code) = LOWER(?) LIMIT 1"
            )
            .get(productCode) as ProductRow | undefined) ??
          undefined)
        : undefined;
      const matchedProduct =
        product ??
        ((this.db
          .prepare(
            "SELECT id, code, name, category, purchase_price, selling_price, unit, alert_threshold, supplier FROM products WHERE LOWER(name) = LOWER(?) LIMIT 1"
          )
          .get(productName) as ProductRow | undefined) ??
          undefined);

      if (!matchedProduct) {
        skipped += 1;
        errors.push(`Ligne ${lineNumber}: produit introuvable (${productCode || productName}).`);
        continue;
      }

      const purchasePrice = Number.isFinite(Number(row.purchasePrice)) && Number(row.purchasePrice) > 0
        ? Number(row.purchasePrice)
        : Number(matchedProduct.purchase_price);
      const sellingPrice = Number.isFinite(Number(row.sellingPrice)) && Number(row.sellingPrice) > 0
        ? Number(row.sellingPrice)
        : Number(matchedProduct.selling_price);
      const supplier = row.supplier.trim() || matchedProduct.supplier;
      const lotNumber = row.lotNumber?.trim() || "";
      const now = new Date().toISOString();

      this.db
        .prepare(
          `
            UPDATE products
            SET purchase_price = ?, selling_price = ?, supplier = ?, updated_at = ?
            WHERE id = ?
          `
        )
        .run(purchasePrice, sellingPrice, supplier, now, matchedProduct.id);

      this.recordReplenishment(matchedProduct.id, quantity, purchasePrice, supplier, actorUserId, lotNumber);
      imported += 1;
    }

    if (imported > 0) {
      this.logAction(
        actorUserId,
        "create",
        "replenishments",
        0,
        `Import CSV d'approvisionnement: ${imported} ligne(s) importee(s), ${skipped} ignoree(s).`
      );
    }

    return { imported, skipped, errors };
  }

  pruneActivityHistory(months: number | "all"): number {
    this.requireSuperAdminAccess("Seul le super administrateur peut nettoyer l'historique.");

    if (months === "all") {
      // Do not create a new audit entry: the user explicitly requested an empty history.
      return this.db.prepare("DELETE FROM audit_logs").run().changes;
    }

    const normalizedMonths = Math.max(1, Math.floor(months));
    const cutoffDate = new Date();
    cutoffDate.setMonth(cutoffDate.getMonth() - normalizedMonths);
    cutoffDate.setHours(0, 0, 0, 0);

    const result = this.db
      .prepare(
        `
          DELETE FROM audit_logs
          WHERE datetime(created_at) < datetime(?)
        `
      )
      .run(cutoffDate.toISOString());

    this.logAction(
      this.getActorUserId(),
      "delete",
      "audit_logs",
      0,
      `Nettoyage de l'historique: ${result.changes} journal(aux) supprime(s) avant ${cutoffDate.toISOString()}.`
    );

    return result.changes;
  }

  listExpenses(): ExpenseItem[] {
    const rows = this.db
      .prepare(`
        SELECT
          e.id,
          e.detail,
          e.nature,
          e.amount,
          e.expense_date,
          e.user_id,
          e.approved_by,
          e.purpose,
          u.full_name AS user_name
        FROM expenses e
        LEFT JOIN users u ON u.id = e.user_id
        ORDER BY datetime(e.expense_date) DESC, e.id DESC
      `)
      .all() as ExpenseRow[];

    return rows.map((row) => ({
      id: row.id,
      detail: row.detail,
      nature: row.nature,
      amount: row.amount,
      date: this.formatDateTime(row.expense_date),
      requestedBy: row.user_name ?? "Utilisateur non precise",
      approvedBy: row.approved_by,
      purpose: row.purpose,
    }));
  }

  saveExpense(draft: ExpenseDraft): ExpenseItem[] {
    this.requirePermission("manage_inventory");
    const actorUserId = this.getActorUserId();
    const detail = draft.detail.trim();
    const nature = draft.nature.trim();
    const approvedBy = draft.approvedBy.trim();
    const purpose = draft.purpose.trim();
    const amount = Number(draft.amount);
    const expenseDate = draft.date?.trim() ? new Date(draft.date).toISOString() : new Date().toISOString();

    if (!detail || !nature || !approvedBy || !purpose) {
      throw new Error("Tous les champs de depense sont obligatoires.");
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Le montant de la depense doit etre superieur a zero.");
    }

    const result = this.db
      .prepare(`
        INSERT INTO expenses (detail, nature, amount, expense_date, user_id, approved_by, purpose)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(detail, nature, amount, expenseDate, actorUserId, approvedBy, purpose);

    const expenseId = Number(result.lastInsertRowid);
    this.logAction(actorUserId, "create", "expenses", expenseId, `Depense engagee ${nature} - ${amount} FC - ${purpose}`);
    return this.listExpenses();
  }

  getDashboardMetrics(): DashboardMetrics {
    const products = this.listProducts();
    const totalStock = products.reduce((sum, item) => sum + item.quantity, 0);
    const today = new Date().toISOString().slice(0, 10);
    const dailySales = this.db
      .prepare("SELECT COUNT(*) AS count FROM sales WHERE substr(sold_at, 1, 10) = ? AND id NOT IN (SELECT sale_id FROM sale_cancellations)")
      .get(today) as { count: number };
    const dailyCybercafeSales = this.db
      .prepare("SELECT COUNT(*) AS count FROM cybercafe_sales WHERE substr(sold_at, 1, 10) = ?")
      .get(today) as { count: number };
    const totalSalesRow = this.db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS total FROM sales WHERE id NOT IN (SELECT sale_id FROM sale_cancellations)").get() as { total: number };
    const totalCybercafeRow = this.db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS total FROM cybercafe_sales").get() as { total: number };
    const totalExpensesRow = this.db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses").get() as { total: number };
    const totalSalesAmount = Number(totalSalesRow.total ?? 0) + Number(totalCybercafeRow.total ?? 0);
    const totalExpenses = Number(totalExpensesRow.total ?? 0);

    return {
      totalStock,
      totalProducts: products.length,
      dailySales: dailySales.count + dailyCybercafeSales.count,
      suppliers: new Set(products.map((item) => item.supplier)).size,
      totalSalesAmount,
      totalExpenses,
      netSalesAmount: totalSalesAmount - totalExpenses,
    };
  }

  listClients(): Client[] {
    const rows = this.db
      .prepare("SELECT id, name, phone, address, email, created_at FROM clients ORDER BY name ASC")
      .all() as ClientRow[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      address: row.address,
      email: row.email,
      createdAt: row.created_at,
    }));
  }

  saveClient(draft: ClientDraft): Client[] {
    this.requirePermission("manage_clients");
    const now = new Date().toISOString();
    const trimmedName = draft.name.trim();
    const trimmedPhone = draft.phone.trim();
    const trimmedAddress = draft.address.trim();
    const trimmedEmail = draft.email.trim();

    if (draft.id) {
      this.requireSuperAdminAccess("Seul le super administrateur peut modifier un client.");
      this.db
        .prepare(`
          UPDATE clients
          SET name = ?, phone = ?, address = ?, email = ?
          WHERE id = ?
        `)
        .run(trimmedName, trimmedPhone, trimmedAddress, trimmedEmail, draft.id);

      this.logAction(this.getActorUserId(), "update", "clients", draft.id, `Mise a jour client ${trimmedName}`);
    } else {
      const result = this.db
        .prepare(`
          INSERT INTO clients (name, phone, address, email, created_at)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(trimmedName, trimmedPhone, trimmedAddress, trimmedEmail, now);

      this.logAction(this.getActorUserId(), "create", "clients", Number(result.lastInsertRowid), `Creation client ${trimmedName}`);
    }

    return this.listClients();
  }

  deleteClient(id: number): Client[] {
    this.requireSuperAdminAccess("Seul le super administrateur peut supprimer un client.");
    this.db.prepare("DELETE FROM clients WHERE id = ?").run(id);
    this.logAction(this.getActorUserId(), "delete", "clients", id, "Suppression client");
    return this.listClients();
  }

  listUsers(): AppUser[] {
    const rows = this.db
      .prepare(`
        SELECT id, full_name, username, email, role, active, created_at, last_login_at
        FROM users
        ORDER BY datetime(created_at) DESC
      `)
      .all() as UserRow[];

    return rows.map((row) => ({
      ...this.mapUserRow(row),
    }));
  }

  saveUser(draft: UserDraft): AppUser[] {
    this.requirePermission("manage_users");
    const now = new Date().toISOString();
    const fullName = draft.fullName.trim();
    const username = draft.username.trim().toLowerCase();
    const email = draft.email.trim().toLowerCase();
    const password = draft.password.trim();

    if (!fullName || !username || !email || !password) {
      throw new Error("Tous les champs utilisateur sont obligatoires.");
    }

    if (password.length < 6) {
      throw new Error("Le mot de passe doit contenir au moins 6 caracteres.");
    }

    const duplicate = this.db
      .prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)")
      .get(username, email) as { id: number } | undefined;

    if (duplicate) {
      throw new Error("Un utilisateur avec ce nom ou cet e-mail existe deja.");
    }

    const result = this.db
      .prepare(`
        INSERT INTO users (full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(fullName, username, email, this.hashPassword(password), this.encryptSyncSecret(password), draft.role, now, now);

    const userId = Number(result.lastInsertRowid);
    this.logAction(this.getActorUserId(userId), "create", "users", userId, `Creation utilisateur ${email}`);
    return this.listUsers();
  }

  authenticateUser(draft: LoginDraft): AppUser | null {
    const identifier = draft.identifier.trim().toLowerCase();
    const password = draft.password.trim();

    if (!identifier || !password) {
      return null;
    }

    const user = this.db
      .prepare(`
        SELECT id, full_name, username, email, password_hash, role, active, created_at, last_login_at
        FROM users
        WHERE LOWER(username) = LOWER(?) OR LOWER(COALESCE(email, '')) = LOWER(?)
        LIMIT 1
      `)
      .get(identifier, identifier) as UserRow | undefined;

    if (!user || !user.password_hash || !Boolean(user.active)) {
      return null;
    }

    if (!this.verifyPassword(password, user.password_hash)) {
      return null;
    }

    const now = new Date().toISOString();
    // Refresh the encrypted sync password at each login (repairs it after a restore or on a new machine).
    const syncSecret = this.encryptSyncSecret(password);
    if (syncSecret) {
      this.db
        .prepare("UPDATE users SET active = 1, last_login_at = ?, auth_sync_password = ? WHERE id = ?")
        .run(now, syncSecret, user.id);
    } else {
      this.db.prepare("UPDATE users SET active = 1, last_login_at = ? WHERE id = ?").run(now, user.id);
    }
    this.sessionUserId = user.id;
    this.sessionSyncSecret = { userId: user.id, password };
    this.logAction(user.id, "update", "users", user.id, "Connexion utilisateur");

    const refreshed = this.getUserRowById(user.id);
    return refreshed ? this.mapUserRow(refreshed) : null;
  }

  cacheCloudAuthenticatedUser(draft: CloudDesktopSessionDraft): AppUser {
    const now = new Date().toISOString();
    const authUserId = draft.authUserId.trim();
    const fullName = draft.fullName.trim();
    const username = draft.username.trim().toLowerCase();
    const email = draft.email.trim().toLowerCase();
    const password = draft.password.trim();

    if (!authUserId || !fullName || !username || !email || !password) {
      throw new Error("Le compte cloud ne contient pas assez d'informations pour etre memorise localement.");
    }

    const existing = this.db
      .prepare(`
        SELECT id, auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at
        FROM users
        WHERE auth_user_id = ?
           OR LOWER(COALESCE(email, '')) = LOWER(?)
           OR LOWER(username) = LOWER(?)
        LIMIT 1
      `)
      .get(authUserId, email, username) as UserRow | undefined;

    if (existing) {
      this.db
        .prepare(`
          UPDATE users
          SET auth_user_id = ?, full_name = ?, username = ?, email = ?, password_hash = ?, auth_sync_password = ?,
              role = ?, active = 1, last_login_at = ?
          WHERE id = ?
        `)
        .run(authUserId, fullName, username, email, this.hashPassword(password), this.encryptSyncSecret(password), draft.role, now, existing.id);
      this.sessionUserId = existing.id;
      this.sessionSyncSecret = { userId: existing.id, password };
      this.logAction(existing.id, "update", "users", existing.id, `Connexion cloud synchronisee localement pour ${email}`);
      const refreshed = this.getUserRowById(existing.id);
      if (!refreshed) {
        throw new Error("Impossible de recharger l'utilisateur local apres la synchronisation cloud.");
      }
      return this.mapUserRow(refreshed);
    }

    const result = this.db
      .prepare(`
        INSERT INTO users (auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(authUserId, fullName, username, email, this.hashPassword(password), this.encryptSyncSecret(password), draft.role, now, now);

    const userId = Number(result.lastInsertRowid);
    this.sessionUserId = userId;
    this.sessionSyncSecret = { userId, password };
    this.logAction(userId, "create", "users", userId, `Compte cloud memorise localement pour ${email}`);
    const created = this.getUserRowById(userId);
    if (!created) {
      throw new Error("Impossible de charger le compte local cree depuis Supabase.");
    }
    return this.mapUserRow(created);
  }

  linkCloudUserProfile(draft: CloudDesktopSessionDraft): AppUser[] {
    this.requirePermission("manage_users");
    const now = new Date().toISOString();
    const authUserId = draft.authUserId.trim();
    const fullName = draft.fullName.trim();
    const username = draft.username.trim().toLowerCase();
    const email = draft.email.trim().toLowerCase();
    const password = draft.password.trim();

    if (!authUserId || !fullName || !username || !email || !password) {
      throw new Error("Le profil cloud ne contient pas assez d'informations pour etre lie localement.");
    }

    const existing = this.db
      .prepare(`
        SELECT id, auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at
        FROM users
        WHERE auth_user_id = ?
           OR LOWER(COALESCE(email, '')) = LOWER(?)
           OR LOWER(username) = LOWER(?)
        LIMIT 1
      `)
      .get(authUserId, email, username) as UserRow | undefined;

    if (existing) {
      this.db
        .prepare(`
          UPDATE users
          SET auth_user_id = ?, full_name = ?, username = ?, email = ?, password_hash = ?, auth_sync_password = ?,
              role = ?, active = 1, last_login_at = ?
          WHERE id = ?
        `)
        .run(authUserId, fullName, username, email, this.hashPassword(password), this.encryptSyncSecret(password), draft.role, now, existing.id);
      this.logAction(this.getActorUserId(existing.id), "update", "users", existing.id, `Compte cloud lie a ${email}`);
      return this.listUsers();
    }

    const result = this.db
      .prepare(`
        INSERT INTO users (auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(authUserId, fullName, username, email, this.hashPassword(password), this.encryptSyncSecret(password), draft.role, now, now);

    const userId = Number(result.lastInsertRowid);
    this.logAction(this.getActorUserId(userId), "create", "users", userId, `Profil cloud importe pour ${email}`);
    return this.listUsers();
  }

  getCurrentSyncCredentials(): DesktopSyncCredentials {
    const actor = this.requireAuthenticatedUser();
    const email = actor.email?.trim().toLowerCase() ?? "";
    const sessionPassword = this.sessionSyncSecret?.userId === actor.id ? this.sessionSyncSecret.password : null;
    const password = (sessionPassword ?? this.decryptSyncSecret(actor.auth_sync_password) ?? "").trim();

    if (!email) {
      throw new Error("Le compte local connecte n'a pas d'email. Ajoutez un email utilisateur avant de synchroniser.");
    }

    if (!password) {
      throw new Error(
        "Le mot de passe de synchronisation cloud n'est pas disponible pour cet utilisateur. Deconnectez-vous puis reconnectez-vous, puis relancez la synchronisation."
      );
    }

    return {
      userId: actor.id,
      email,
      password,
      role: actor.role as UserRole,
    };
  }

  restoreUserSession(userId: number): AppUser | null {
    const user = this.getUserRowById(userId);

    if (!user || !Boolean(user.active)) {
      this.sessionUserId = null;
      return null;
    }

    this.sessionUserId = user.id;
    return this.mapUserRow(user);
  }

  logoutUser() {
    if (this.sessionUserId) {
      this.logAction(this.sessionUserId, "update", "users", this.sessionUserId, "Deconnexion utilisateur");
    }
    this.sessionUserId = null;
    this.sessionSyncSecret = null;
  }

  changeUserPassword(draft: PasswordChangeDraft): AppUser[] {
    const actor = this.requireAuthenticatedUser();
    const targetUser = this.getUserRowById(draft.userId);
    const newPassword = draft.newPassword.trim();

    if (!targetUser) {
      throw new Error("Utilisateur introuvable.");
    }

    if (newPassword.length < 6) {
      throw new Error("Le nouveau mot de passe doit contenir au moins 6 caracteres.");
    }

    const isOwnAccount = actor.id === targetUser.id;
    const isSuperAdmin = actor.role === "Super admin";

    if (!isOwnAccount && !isSuperAdmin) {
      throw new Error("Seul le super administrateur peut reinitialiser le mot de passe d'un autre utilisateur.");
    }

    if (!isSuperAdmin || isOwnAccount) {
      const currentPassword = draft.currentPassword?.trim() ?? "";
      if (!currentPassword || !targetUser.password_hash || !this.verifyPassword(currentPassword, targetUser.password_hash)) {
        throw new Error("Le mot de passe actuel est incorrect.");
      }
    }

    this.db
      .prepare("UPDATE users SET password_hash = ?, auth_sync_password = ? WHERE id = ?")
      .run(this.hashPassword(newPassword), this.encryptSyncSecret(newPassword), targetUser.id);
    if (targetUser.id === this.sessionUserId) {
      this.sessionSyncSecret = { userId: targetUser.id, password: newPassword };
    }
    this.logAction(actor.id, "update", "users", targetUser.id, `Mot de passe mis a jour pour ${targetUser.email ?? targetUser.username}`);
    return this.listUsers();
  }

  setUserActive(userId: number, active: boolean): AppUser[] {
    this.requirePermission("manage_users");
    const actor = this.requireAuthenticatedUser();
    const targetUser = this.getUserRowById(userId);

    if (!targetUser) {
      throw new Error("Utilisateur introuvable.");
    }

    if (actor.id === targetUser.id && !active) {
      throw new Error("Vous ne pouvez pas desactiver votre propre compte.");
    }

    if (!active && targetUser.role === "Super admin") {
      const superAdminCount = this.db
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'Super admin' AND active = 1 AND id != ?")
        .get(userId) as { count: number };

      if (superAdminCount.count === 0) {
        throw new Error("Au moins un super administrateur actif doit rester disponible.");
      }
    }

    const lastLoginAt = active ? new Date().toISOString() : targetUser.last_login_at;
    this.db.prepare("UPDATE users SET active = ?, last_login_at = ? WHERE id = ?").run(active ? 1 : 0, lastLoginAt, userId);
    this.logAction(actor.id, "update", "users", userId, active ? "Activation du compte utilisateur" : "Desactivation du compte utilisateur");
    return this.listUsers();
  }

  updateUserRole(userId: number, role: UserRole): AppUser[] {
    this.requirePermission("manage_users");
    const targetUser = this.getUserRowById(userId);

    if (!targetUser) {
      throw new Error("Utilisateur introuvable.");
    }

    if (targetUser.role === "Super admin" && role !== "Super admin") {
      const superAdminCount = this.db
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'Super admin' AND active = 1 AND id != ?")
        .get(userId) as { count: number };

      if (superAdminCount.count === 0) {
        throw new Error("Au moins un super administrateur actif doit rester disponible.");
      }
    }

    this.db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
    this.logAction(this.getActorUserId(userId), "update", "users", userId, `Changement de role vers ${role}`);
    return this.listUsers();
  }

  refreshUserAccess(userId: number): AppUser[] {
    this.requirePermission("manage_users");
    const now = new Date().toISOString();
    this.db.prepare("UPDATE users SET active = 1, last_login_at = ? WHERE id = ?").run(now, userId);
    this.logAction(this.getActorUserId(userId), "update", "users", userId, "Reinitialisation d'acces utilisateur");
    return this.listUsers();
  }

  deleteUser(userId: number): AppUser[] {
    this.requirePermission("manage_users");
    const actorUserId = this.getActorUserId(userId);
    const targetUser = this.getUserRowById(userId);

    if (!targetUser) {
      throw new Error("Utilisateur introuvable.");
    }

    if (actorUserId === userId) {
      throw new Error("Vous ne pouvez pas supprimer votre propre compte.");
    }

    if (targetUser.role === "Super admin") {
      const superAdminCount = this.db
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'Super admin' AND active = 1 AND id != ?")
        .get(userId) as { count: number };

      if (superAdminCount.count === 0) {
        throw new Error("Au moins un super administrateur actif doit rester disponible.");
      }
    }

    this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    this.logAction(actorUserId, "delete", "users", userId, "Suppression utilisateur");
    return this.listUsers();
  }

  getCurrentStock(): StockRow[] {
    const rows = this.db
      .prepare(`
        SELECT product_id, product_name, quantity_in, quantity_out, current_stock, alert_threshold
        FROM current_stock_view
        ORDER BY product_name ASC
      `)
      .all() as StockCurrentRow[];

    return rows.map((row) => ({
      productId: row.product_id,
      productName: row.product_name,
      quantityIn: row.quantity_in,
      quantityOut: row.quantity_out,
      currentStock: row.current_stock,
      alertThreshold: row.alert_threshold,
    }));
  }

  getSaleDetail(saleId: number): SaleDetail | null {
    const sale = this.db
      .prepare(`
        SELECT
          s.id,
          s.reference,
          c.name AS client_name,
          s.sold_at,
          s.total_amount,
          s.payment_method,
          (
            SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id
          ) + (
            SELECT COUNT(*) FROM sale_service_items ssi WHERE ssi.sale_id = s.id
          ) AS items_count,${SALE_CREDIT_COLUMNS_SQL},
          s.invoice_currency,
          s.invoice_rate
        FROM sales s
        LEFT JOIN clients c ON c.id = s.client_id
        WHERE s.id = ?
      `)
      .get(saleId) as SaleRow | undefined;

    if (!sale) {
      return null;
    }

    const items = this.db
      .prepare(`
        SELECT
          'product' AS line_type,
          si.product_id,
          NULL AS service_id,
          p.name AS product_name,
          p.category AS category,
          si.quantity,
          si.unit_price,
          si.line_total,
          si.pack_label,
          si.pack_count,
          si.pack_size
        FROM sale_items si
        INNER JOIN products p ON p.id = si.product_id
        WHERE si.sale_id = ?
        UNION ALL
        SELECT
          'service' AS line_type,
          NULL AS product_id,
          ssi.service_id,
          sv.name AS product_name,
          sv.category AS category,
          ssi.quantity,
          ssi.unit_price,
          ssi.line_total,
          NULL AS pack_label,
          NULL AS pack_count,
          NULL AS pack_size
        FROM sale_service_items ssi
        INNER JOIN services sv ON sv.id = ssi.service_id
        WHERE ssi.sale_id = ?
        ORDER BY line_type ASC
      `)
      .all(saleId, saleId) as SaleItemRow[];

    const detailItems: SaleDetailItem[] = items.map((item) => ({
      lineType: item.line_type,
      productId: item.product_id ?? undefined,
      serviceId: item.service_id ?? undefined,
      productName: item.product_name,
      category: item.category ?? undefined,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
      packLabel: item.pack_label ?? null,
      packCount: item.pack_count ?? null,
      packSize: item.pack_size ?? null,
    }));

    return {
      id: sale.id,
      reference: sale.reference,
      clientName: sale.client_name ?? "Client comptoir",
      date: this.formatDate(sale.sold_at),
      amount: sale.total_amount,
      paymentMethod: sale.payment_method,
      items: detailItems,
      ...this.mapSaleCredit(sale),
      invoiceCurrency: (sale as { invoice_currency?: string | null }).invoice_currency === "USD" ? "USD" : "CDF",
      invoiceRate: Number((sale as { invoice_rate?: number | null }).invoice_rate) > 0 ? Number((sale as { invoice_rate?: number | null }).invoice_rate) : null,
      payments: this.listDebtPayments(sale.id).reverse(),
    };
  }

  private recordInitialStock(productId: number, quantity: number, purchasePrice: number, userId: number | null) {
    const now = new Date().toISOString();
    const cycleId = this.getCurrentInventoryCycleId();
    const result = this.db
      .prepare(`
        INSERT INTO initial_stocks (product_id, quantity, purchase_price, stock_date, cycle_id, user_id, note)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(productId, quantity, purchasePrice, now, cycleId, userId, "Stock initial");

    this.db
      .prepare(`
        INSERT INTO stock_movements (product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id)
        VALUES (?, 'stock_initial', ?, 'initial_stocks', ?, ?, ?, ?)
      `)
      .run(productId, quantity, Number(result.lastInsertRowid), now, cycleId, userId);
  }

  private recordReplenishment(
    productId: number,
    quantity: number,
    purchasePrice: number,
    supplier: string,
    userId: number | null,
    lotNumber = ""
  ) {
    const now = new Date().toISOString();
    const cycleId = this.getCurrentInventoryCycleId();
    const result = this.db
      .prepare(`
        INSERT INTO replenishments (product_id, quantity, purchase_price, supplier, lot_number, transport_total, replenished_at, cycle_id, user_id, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(productId, quantity, purchasePrice, supplier, lotNumber || null, 0, now, cycleId, userId, "Reapprovisionnement");

    this.db
      .prepare(`
        INSERT INTO stock_movements (product_id, movement_type, quantity, source_table, source_id, movement_date, cycle_id, user_id)
        VALUES (?, 'reapprovisionnement', ?, 'replenishments', ?, ?, ?, ?)
      `)
      .run(productId, quantity, Number(result.lastInsertRowid), now, cycleId, userId);
  }

  private getActorUserId(preferredUserId?: number): number | null {
    if (this.sessionUserId) {
      const currentSessionUser = this.getUserRowById(this.sessionUserId);

      if (currentSessionUser) {
        return currentSessionUser.id;
      }
    }

    if (preferredUserId) {
      const preferred = this.getUserRowById(preferredUserId);

      if (preferred) {
        return preferred.id;
      }
    }

    const firstUser = this.db.prepare("SELECT id FROM users ORDER BY id ASC LIMIT 1").get() as
      | { id: number }
      | undefined;

    return firstUser?.id ?? null;
  }

  private logAction(userId: number | null, action: string, targetTable: string, targetId: number, details: string) {
    const actor = userId ? this.getUserRowById(userId) : undefined;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO audit_logs (user_id, action, target_table, target_id, details, actor_name, actor_username, source_device, source_platform, created_at, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        userId,
        action,
        targetTable,
        targetId,
        details,
        actor?.full_name ?? null,
        actor?.username ?? null,
        this.getSourceDeviceLabel(),
        this.isOffline() ? OFFLINE_DESKTOP_PLATFORM : "desktop",
        createdAt,
        isSessionAuditLog(targetTable, details) ? createdAt : null
      );
  }

  private parseCsvLine(line: string) {
    const values: string[] = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === '"') {
        if (quoted && line[index + 1] === '"') {
          value += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (character === "," && !quoted) {
        values.push(value);
        value = "";
      } else {
        value += character;
      }
    }
    values.push(value);
    return values;
  }

  private formatAuditActorLabel(row: AuditLogRow) {
    const actorName = row.user_name ?? row.actor_name ?? "Utilisateur non precise";
    const actorUsername = row.actor_username ? ` [${row.actor_username}]` : "";
    const platform = displayAuditPlatform(row.source_platform);
    const sourcePlatform = platform ? ` - ${platform}` : "";
    const sourceDevice = row.source_device ? ` - ${row.source_device}` : "";
    return `${actorName}${actorUsername}${sourcePlatform}${sourceDevice}`;
  }

  private getSourceDeviceLabel() {
    const rawName = process.env.COMPUTERNAME || os.hostname() || "Poste local";
    return rawName.trim() || "Poste local";
  }

  private mapUserRow(row: UserRow): AppUser {
    return {
      id: row.id,
      fullName: row.full_name,
      username: row.username,
      email: row.email ?? `${row.username}@lacouronne`,
      role: row.role as UserRole,
      active: Boolean(row.active),
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at ?? row.created_at,
    };
  }

  private getUserRowById(userId: number) {
    return this.db
      .prepare(`
        SELECT id, auth_user_id, full_name, username, email, password_hash, auth_sync_password, role, active, created_at, last_login_at
        FROM users
        WHERE id = ?
      `)
      .get(userId) as UserRow | undefined;
  }

  private requirePermission(permission: Permission) {
    const actor = this.requireAuthenticatedUser();

    if (actor.role === "Super admin") {
      return;
    }

    if (permission === "manage_users") {
      throw new Error("Seul le super administrateur peut gerer les utilisateurs.");
    }

    if (actor.role === "Administrateur") {
      return;
    }

    if (actor.role === "Employe" && (permission === "manage_clients" || permission === "manage_sales")) {
      return;
    }

    throw new Error("Votre profil ne permet pas cette action.");
  }

  private requireAuthenticatedUser() {
    const actor = this.sessionUserId ? this.getUserRowById(this.sessionUserId) : undefined;

    if (!actor) {
      throw new Error("Veuillez vous connecter pour effectuer cette action.");
    }

    return actor;
  }

  private hashPassword(password: string) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `${salt}:${hash}`;
  }

  private verifyPassword(password: string, storedHash: string) {
    const [salt, expectedHash] = storedHash.split(":");

    if (!salt || !expectedHash) {
      return false;
    }

    const actualHash = crypto.scryptSync(password, salt, 64).toString("hex");
    return crypto.timingSafeEqual(Buffer.from(actualHash, "hex"), Buffer.from(expectedHash, "hex"));
  }

  private getProductCategoryCode(category: string) {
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

  private generateProductCode(category: string) {
    const prefix = `PAP-${this.getProductCategoryCode(category)}-`;
    const rows = this.db
      .prepare("SELECT code FROM products WHERE code LIKE ?")
      .all(`${prefix}%`) as Array<{ code: string }>;
    const nextIndex =
      rows.reduce((max, row) => {
        const numericPart = Number(row.code.slice(prefix.length));
        return Number.isFinite(numericPart) ? Math.max(max, numericPart) : max;
      }, 0) + 1;

    return `${prefix}${String(nextIndex).padStart(3, "0")}`;
  }

  private generateSaleReference() {
    if (!this.getDeviceCode()) {
      throw new Error(
        "Ce poste n'a pas encore de code (P1, P2...). Le super administrateur doit le definir dans Stock initial > Code poste avant la premiere vente."
      );
    }

    const sequence = this.getCurrentInvoiceSequence();
    const reference = this.buildInvoiceReference(sequence.current_year, sequence.series_index, sequence.next_number);

    this.db
      .prepare(`
        UPDATE invoice_sequence_settings
        SET next_number = ?, updated_at = ?
        WHERE id = 1
      `)
      .run(sequence.next_number + 1, new Date().toISOString());

    return reference;
  }

  private getCurrentInvoiceSequence() {
    this.ensureInvoiceSequenceSettings();
    const sequence = this.db
      .prepare("SELECT current_year, series_index, next_number FROM invoice_sequence_settings WHERE id = 1")
      .get() as InvoiceSequenceRow | undefined;

    if (!sequence) {
      throw new Error("La configuration de numerotation des factures est introuvable.");
    }

    return sequence;
  }

  private buildInvoiceReference(year: number, seriesIndex: number, nextNumber: number) {
    // Format Fact-SA26-P1-0001: the device code keeps numbers unique across PCs, even offline.
    const seriesCode = `S${this.getInvoiceSeriesLabel(seriesIndex)}${String(year).slice(-2)}`;
    const deviceCode = this.getDeviceCode() ?? "P?";
    return `Fact-${seriesCode}-${deviceCode}-${String(nextNumber).padStart(4, "0")}`;
  }

  private getCurrentInventoryCycleId() {
    this.ensureInventoryCycleSeed();
    const cycle = this.db
      .prepare("SELECT id FROM inventory_cycles ORDER BY started_at DESC, id DESC LIMIT 1")
      .get() as { id: number } | undefined;

    if (!cycle) {
      throw new Error("Le cycle d'inventaire courant est introuvable.");
    }

    return cycle.id;
  }

  private getInvoiceSeriesLabel(seriesIndex: number) {
    let index = seriesIndex;
    let label = "";

    do {
      label = String.fromCharCode(65 + (index % 26)) + label;
      index = Math.floor(index / 26) - 1;
    } while (index >= 0);

    return label;
  }

  private mergeSaleItems(items: SaleItemDraft[]) {
    const grouped = new Map<number, number>();

    items.forEach((item) => {
      grouped.set(item.productId, (grouped.get(item.productId) ?? 0) + item.quantity);
    });

    return Array.from(grouped.entries()).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));
  }

  private mergeSaleServiceItems(items: SaleServiceItemDraft[]) {
    const grouped = new Map<number, number>();

    items.forEach((item) => {
      grouped.set(item.serviceId, (grouped.get(item.serviceId) ?? 0) + item.quantity);
    });

    return Array.from(grouped.entries()).map(([serviceId, quantity]) => ({
      serviceId,
      quantity,
    }));
  }

  private formatDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("fr-FR");
  }

  private formatDateTime(value: string) {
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

  private formatActionLabel(action: string) {
    switch (action) {
      case "create":
        return "Creation";
      case "update":
        return "Mise a jour";
      case "delete":
        return "Suppression";
      case "cancel":
        return "Annulation";
      default:
        return action;
    }
  }

  private formatTargetLabel(targetTable: string, targetId: number | null) {
    const labelMap: Record<string, string> = {
      products: "Produit",
      clients: "Client",
      users: "Utilisateur",
      sales: "Vente",
      expenses: "Depense",
      initial_stocks: "Stock initial",
      replenishments: "Reapprovisionnement",
      debt_payments: "Versement",
      purchase_orders: "Bon de commande",
      document_marks: "Signature et cachet",
      proformas: "Proforma",
      client_document_profiles: "Informations par client",
    };

    const label = labelMap[targetTable] ?? targetTable;
    return targetId ? `${label} #${targetId}` : label;
  }
}
