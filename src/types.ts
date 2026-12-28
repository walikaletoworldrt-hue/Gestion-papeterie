export type TabId =
  | "dashboard"
  | "products"
  | "services"
  | "expenses"
  | "initial-stock"
  | "replenishments"
  | "sales"
  | "cybercafe"
  | "current-stock"
  | "utilisateurs"
  | "history"
  | "debts"
  | "orders" | "proformas";

export type Product = {
  id: number;
  code: string;
  name: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  quantity: number;
  unit: string;
  alertThreshold: number;
  supplier: string;
  updatedAt: string;
  /** Selling by the pack (ream, box...): name, units per pack, price of one pack. Null = by the unit only. */
  packLabel: string | null;
  packSize: number | null;
  packPrice: number | null;
};

export type ProductDraft = {
  code?: string;
  name: string;
  category?: string;
  purchasePrice: number;
  sellingPrice: number;
  quantity: number;
  unit?: string;
  alertThreshold?: number;
  supplier: string;
  replenishmentLotNumber?: string;
  packLabel?: string | null;
  packSize?: number | null;
  packPrice?: number | null;
};

/** Product information edited from "Modifier": never the quantity, which only changes through stock movements. */
export type ProductDetailsDraft = {
  code: string;
  name: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  unit: string;
  alertThreshold: number;
  supplier: string;
  packLabel?: string | null;
  packSize?: number | null;
  packPrice?: number | null;
};

/** Initial stock of a product for the current inventory cycle. */
export type InitialStockItem = {
  productId: number;
  quantity: number;
};

export type InitialStockCorrectionDraft = {
  productId: number;
  quantity: number;
  reason: string;
};

export type Service = {
  id: number;
  name: string;
  category: string;
  unitPrice: number;
  description: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ServiceDraft = {
  name: string;
  category: string;
  unitPrice: number;
  description: string;
  active?: boolean;
};

export type CybercafeTariff = {
  id: number;
  name: string;
  unitPrice: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CybercafeTariffDraft = {
  id?: number;
  name: string;
  unitPrice: number;
  active?: boolean;
};

export type CybercafeSale = {
  id: number;
  tariffId: number;
  tariffName: string;
  unitPrice: number;
  quantity: number;
  amount: number;
  date: string;
  paymentMethod: string;
  note: string;
  userName: string;
};

export type CybercafeSaleDraft = {
  tariffId: number;
  quantity: number;
  amount?: number;
  date: string;
  paymentMethod: string;
  note: string;
};

export type MikhmonSale = {
  id: number;
  date: string;
  time: string;
  username: string;
  profile: string;
  comment: string;
  amount: number;
};

export type MikhmonImportSummary = {
  imported: number;
  skipped: number;
  totalAmount: number;
  ticketCount: number;
  errors: string[];
};

export type SupplyHistoryItem = {
  id: number;
  date: string;
  product: string;
  quantity: number;
  supplier: string;
  purchasePrice: number;
  sellingPrice: number;
  amount: number;
  lotNumber?: string;
  transportTotal?: number;
  movementType: "stock_initial" | "reapprovisionnement" | "vente";
};

export type ReplenishmentImportSummary = {
  imported: number;
  skipped: number;
  errors: string[];
};

export type ActivityHistoryItem = {
  id: number;
  date: string;
  timestamp?: string;
  action: string;
  target: string;
  details: string;
  user: string;
  /** Done on a PC without Internet, sent later by the sync. */
  offline?: boolean;
};

export type ExpenseItem = {
  id: number;
  detail: string;
  nature: string;
  amount: number;
  date: string;
  requestedBy: string;
  approvedBy: string;
  purpose: string;
};

export type ExpenseDraft = {
  detail: string;
  nature: string;
  amount: number;
  date: string;
  approvedBy: string;
  purpose: string;
};

export type DashboardMetrics = {
  totalStock: number;
  totalProducts: number;
  dailySales: number;
  suppliers: number;
  totalSalesAmount?: number;
  totalExpenses?: number;
  netSalesAmount?: number;
};

export type SaleDraft = {
  clientId: number | null;
  /** Name typed at the sale. When filled, it wins over clientId: the client is found by name or created. */
  clientName?: string;
  /** Day of the sale (YYYY-MM-DD). Empty means now. */
  soldOn?: string;
  paymentMethod: string;
  items: SaleItemDraft[];
  serviceItems: SaleServiceItemDraft[];
  /** Credit sale only (paymentMethod "Credit"): phone of the client, down payment, last day to pay (YYYY-MM-DD). */
  clientPhone?: string;
  creditAmountPaid?: number;
  dueDate?: string;
};

export type SaleItemDraft = {
  productId: number;
  /** Counted in the chosen sale unit: sheets, or reams when saleUnit is "pack". */
  quantity: number;
  saleUnit?: "unit" | "pack";
};

export type SaleServiceItemDraft = {
  serviceId: number;
  quantity: number;
};

/** Why and by whom a sale was cancelled. A cancelled sale stays visible but counts nowhere. */
export type SaleCancellation = { reason: string; date: string; userName: string };

export type SaleRecord = {
  id: number;
  reference: string;
  clientName: string;
  date: string;
  amount: number;
  paymentMethod: string;
  status: "Payee" | "En attente";
  itemsCount: number;
  /** What was sold, on one line ("2 x Cahier, 1 Rame Papier A4"), shown in the sales list. */
  itemsSummary?: string;
  /** Products and services sold, with their amount (dashboard ranking). */
  lines?: Array<{ name: string; amount: number }>;
  /** Sale on credit: the client pays later, all or part. */
  isCredit: boolean;
  /** Paid so far: down payment at the sale plus later repayments (the full amount for a cash sale). */
  amountPaid: number;
  /** Still owed (0 when paid in full). */
  balanceDue: number;
  /** Last day to pay (YYYY-MM-DD), credit sales only. */
  dueDate: string | null;
  clientPhone: string;
  /** Day of the sale (YYYY-MM-DD, this computer's calendar). */
  soldOn: string;
  cancellation?: SaleCancellation | null;
};

export type SaleDetailItem = {
  lineType: "product" | "service";
  productId?: number;
  serviceId?: number;
  productName: string;
  category?: string;
  /** Units taken out of stock (sheets, pens...). */
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** Sold by the pack: "Rame", number of packs and units per pack. */
  packLabel?: string | null;
  packCount?: number | null;
  packSize?: number | null;
};

export type SaleDetail = {
  id: number;
  reference: string;
  clientName: string;
  date: string;
  amount: number;
  paymentMethod: string;
  status: "Payee" | "En attente";
  items: SaleDetailItem[];
  /** Sale on credit: the client pays later, all or part. */
  isCredit: boolean;
  /** Paid so far: down payment at the sale plus later repayments (the full amount for a cash sale). */
  amountPaid: number;
  /** Still owed (0 when paid in full). */
  balanceDue: number;
  /** Last day to pay (YYYY-MM-DD), credit sales only. */
  dueDate: string | null;
  clientPhone: string;
  /** Day of the sale (YYYY-MM-DD, this computer's calendar). */
  soldOn: string;
  cancellation?: SaleCancellation | null;
  /** Repayments received after the sale, oldest first. */
  payments: DebtPayment[];
  /** A4 invoice printed in dollars with this rate (francs for 1 $). The sale itself stays in francs. */
  invoiceCurrency?: DocumentCurrency | null;
  invoiceRate?: number | null;
};

export type DebtPayment = {
  id: number;
  saleId: number;
  saleReference: string;
  clientName: string;
  amount: number;
  /** ISO timestamp of the repayment. */
  paidAt: string;
  /** Day of the repayment (YYYY-MM-DD, this computer's calendar). */
  paidOn: string;
  date: string;
  paymentMethod: string;
  note: string;
  userName: string;
};

export type DebtPaymentDraft = {
  saleId: number;
  amount: number;
  paymentMethod: string;
  note: string;
};

/** Purchase order life: draft (editable) -> sent -> partly received -> received; cancelled at any time before full receipt. */
export type PurchaseOrderStatus = "brouillon" | "envoyee" | "partielle" | "recue" | "annulee";

export type PurchaseOrderItem = {
  id: number;
  /** Null for an article not (yet) in the product list. */
  productId: number | null;
  productCode: string;
  itemName: string;
  unit: string;
  /** Ordered by the pack (ream, box...): name and units per pack. Null = ordered by the unit. */
  packLabel: string | null;
  packSize: number | null;
  /** Quantity ordered, in packs when packLabel is set, otherwise in units. */
  quantity: number;
  /** Quantity received so far, same unit as quantity. */
  quantityReceived: number;
  /** Price given by the supplier for one ordered unit (one pack when ordered by the pack). Null = no price yet. */
  quotedPrice: number | null;
  /** Price exactly as given, when it was not for the ordered unit: quotedLotPrice for quotedLotSize stock units. */
  quotedLotPrice: number | null;
  quotedLotSize: number | null;
  note: string;
};

/** Document received for an order (photo or PDF of the prices). The file itself is in Supabase Storage. */
export type PurchaseOrderFile = {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  addedAt: string;
  userName: string;
  /** Added on this PC and not sent to the cloud yet. */
  pendingUpload: boolean;
};

export type PurchaseOrder = {
  id: number;
  reference: string;
  supplier: string;
  status: PurchaseOrderStatus;
  note: string;
  createdAt: string;
  sentAt: string | null;
  receivedAt: string | null;
  /** Number of receptions already recorded (used to name the stock lots). */
  receiptsCount: number;
  userName: string;
  /** Day (YYYY-MM-DD) the supplier's prices were received. Null = no price yet. */
  quotedAt: string | null;
  quoteNote: string;
  /** Francs for 1 $ when the prices were given in dollars. Null = given in francs. The prices themselves are always kept in francs. */
  quoteUsdRate: number | null;
  items: PurchaseOrderItem[];
  files: PurchaseOrderFile[];
};

export type PurchaseOrderQuoteDraft = {
  orderId: number;
  quotedAt: string;
  note: string;
  /** Set when the prices below are in dollars: francs for 1 $. */
  usdRate?: number | null;
  /** Price of lotSize stock units (1 = the piece; left out = one ordered unit); null = no price for this article. */
  prices: Array<{ itemId: number; price: number | null; lotSize?: number }>;
};

export type PurchaseOrderFileDraft = {
  orderId: number;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
};

/** File waiting to be sent to (or removed from) the cloud. */
export type PurchaseOrderFileTransfer = {
  storagePath: string;
  action: "upload" | "delete";
  mimeType: string;
};

export type PurchaseOrderItemDraft = {
  productId: number | null;
  itemName: string;
  unit: string;
  packLabel: string | null;
  packSize: number | null;
  quantity: number;
  note: string;
};

export type PurchaseOrderDraft = {
  /** Set to update an existing draft order. */
  id?: number;
  supplier: string;
  note: string;
  items: PurchaseOrderItemDraft[];
};

export type PurchaseOrderReceiptLine = {
  itemId: number;
  /** Quantity received now, same unit as the ordered quantity (packs or units). */
  quantity: number;
  /** Purchase price of one ordered unit (one pack when ordered by the pack). Used by the super admin only. */
  purchasePrice?: number;
};

export type PurchaseOrderReceiptDraft = {
  orderId: number;
  lines: PurchaseOrderReceiptLine[];
};

export type Client = {
  id: number;
  name: string;
  phone: string;
  address: string;
  email: string;
  createdAt: string;
};

export type ClientDraft = {
  id?: number;
  name: string;
  phone: string;
  address: string;
  email: string;
};

export type UserRole = "Administrateur" | "Super admin" | "Employe";

export type AppUser = {
  id: number;
  fullName: string;
  username: string;
  email: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string;
};

export type UserDraft = {
  fullName: string;
  username: string;
  email: string;
  role: UserRole;
  password: string;
};

export type LoginDraft = {
  identifier: string;
  password: string;
};

export type CloudDesktopSessionDraft = {
  authUserId: string;
  fullName: string;
  username: string;
  email: string;
  role: UserRole;
  password: string;
};

export type DesktopSyncCredentials = {
  userId: number;
  email: string;
  password: string;
  role: UserRole;
};

export type PasswordChangeDraft = {
  userId: number;
  currentPassword?: string;
  newPassword: string;
};

export type StockRow = {
  productId: number;
  productName: string;
  quantityIn: number;
  quantityOut: number;
  currentStock: number;
  alertThreshold: number;
};

export type InvoiceSeriesInfo = {
  seriesLabel: string;
  year: number;
  yearCode: string;
  nextNumber: number;
  nextReference: string;
  lastReference: string | null;
  /** Code of the device that issues the invoices (P1, P2... for PCs, W for the web). Null until configured. */
  deviceCode: string | null;
};

export type SyncStatus = {
  available: boolean;
  online: boolean;
  lastSyncedAt: string | null;
  pendingChanges: number;
};

export type SyncConflictBucket = {
  key: string;
  label: string;
  count: number;
};

export type SyncPendingOverview = {
  buckets: SyncConflictBucket[];
  latestChangedAt: string | null;
};

export type SyncConflictPreview = {
  localPendingChanges: number;
  localLastChangeAt: string | null;
  cloudLastChangeAt: string | null;
  localBuckets: SyncConflictBucket[];
  cloudBuckets: SyncConflictBucket[];
};

export type SyncSnapshot = {
  users: Array<Record<string, unknown>>;
  products: Array<Record<string, unknown>>;
  services: Array<Record<string, unknown>>;
  cybercafeTariffs: Array<Record<string, unknown>>;
  clients: Array<Record<string, unknown>>;
  expenses: Array<Record<string, unknown>>;
  initialStocks: Array<Record<string, unknown>>;
  replenishments: Array<Record<string, unknown>>;
  sales: Array<Record<string, unknown>>;
  saleItems: Array<Record<string, unknown>>;
  saleServiceItems: Array<Record<string, unknown>>;
  cybercafeSales: Array<Record<string, unknown>>;
  mikhmonSales: Array<Record<string, unknown>>;
  stockMovements: Array<Record<string, unknown>>;
  auditLogs: Array<Record<string, unknown>>;
  invoiceSequences: Array<Record<string, unknown>>;
  inventoryCycles: Array<Record<string, unknown>>;
  /** Missing in backups made before credit sales existed. */
  debtPayments?: Array<Record<string, unknown>>;
  /** Missing in backups made before sales could be cancelled. */
  saleCancellations?: Array<Record<string, unknown>>;
  /** Missing in backups made before purchase orders existed. */
  purchaseOrders?: Array<Record<string, unknown>>;
  purchaseOrderItems?: Array<Record<string, unknown>>;
  /** Description of the documents only: the files are not in the backup. */
  purchaseOrderFiles?: Array<Record<string, unknown>>;
  /** Missing in backups made before proformas existed. */
  proformas?: Array<Record<string, unknown>>;
  proformaItems?: Array<Record<string, unknown>>;
  clientDocumentProfiles?: Array<Record<string, unknown>>;
};

/** Daily copy of this PC's data in a MEGA or OneDrive folder. */
export type BackupFolderStatus = {
  folder: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
};

/** Price offer for a client: never linked to the sales or the stock. */
export type ProformaItem = {
  id: number;
  productId: number | null;
  /** Product code given by the client (e.g. ADAPCOMS2 for MSF-H), typed by hand. "" = none. */
  productCode: string;
  serviceId: number | null;
  itemName: string;
  unit: string;
  /** Sold by the pack (ream, box...): name and units per pack. Null = by the unit. */
  packLabel: string | null;
  packSize: number | null;
  /** In packs when packLabel is set, otherwise in units. */
  quantity: number;
  /** Price of one pack or one unit. */
  unitPrice: number;
};

export type Proforma = {
  id: number;
  reference: string;
  /** Currency of the prices; in dollars, exchangeRate = francs for 1 $. */
  currency: DocumentCurrency;
  exchangeRate: number | null;
  clientName: string;
  clientPhone: string;
  /** Last day (YYYY-MM-DD) the prices are valid. */
  validUntil: string | null;
  note: string;
  createdAt: string;
  userName: string;
  items: ProformaItem[];
};

export type ProformaDraft = {
  id?: number;
  currency?: DocumentCurrency;
  exchangeRate?: number | null;
  clientName: string;
  clientPhone: string;
  validUntil: string;
  note: string;
  items: Array<{
    productId: number | null;
    serviceId: number | null;
    /** Client's own product code, typed by hand. */
    productCode?: string;
    itemName: string;
    unit: string;
    saleUnit: "unit" | "pack";
    quantity: number;
    /** Used for administrators only; the others get the catalogue price. */
    unitPrice?: number;
  }>;
};

/** Currency printed on a document. The books always stay in francs (CDF). */
export type DocumentCurrency = "CDF" | "USD";

export type CompanyInfoKey = "rccm" | "idNat" | "impot" | "phone";

/** Numbers printed under the company name. An empty string = not printed. */
export type CompanyInfo = Record<CompanyInfoKey, string>;

/** A client who does not get the usual numbers. null = usual value, "" = hidden, other text = replaced. */
export type ClientDocumentProfile = {
  id: number;
  clientName: string;
  /** Name in lower case: the client is recognised by name on sales and proformas. */
  clientKey: string;
} & Record<CompanyInfoKey, string | null>;

export type ClientDocumentProfileDraft = { id?: number; clientName: string } & Record<CompanyInfoKey, string | null>;

export type DocumentMarkKind = "signature" | "cachet";

/** PNG images (data addresses) printed on the documents. The signature is only given to the super admin. */
export type DocumentMarks = Record<DocumentMarkKind, string | null>;

export type DesktopApi = {
  /** True while a request runs (saving, printing, "save as" window). */
  isBusy: () => boolean;
  openWhatsapp: (number: string | null, message: string) => Promise<void>;
  listProformas: () => Promise<Proforma[]>;
  setSaleInvoiceCurrency: (saleId: number, currency: DocumentCurrency, rate: number | null) => Promise<SaleDetail | null>;
  listClientDocumentProfiles: () => Promise<ClientDocumentProfile[]>;
  saveClientDocumentProfile: (draft: ClientDocumentProfileDraft) => Promise<ClientDocumentProfile[]>;
  deleteClientDocumentProfile: (id: number) => Promise<ClientDocumentProfile[]>;
  saveProforma: (draft: ProformaDraft) => Promise<Proforma[]>;
  deleteProformas: (ids: number[]) => Promise<Proforma[]>;
  getDocumentMarks: () => Promise<DocumentMarks>;
  saveDocumentMark: (kind: DocumentMarkKind, image: string | null) => Promise<DocumentMarks>;
  listDocumentMarksToSend: () => Promise<Array<{ kind: DocumentMarkKind; image: string | null; changedAt: string }>>;
  finishDocumentMarkSend: (kind: DocumentMarkKind, changedAt: string, updatedAt: string) => Promise<void>;
  listDocumentMarkVersions: () => Promise<Array<{ kind: DocumentMarkKind; updatedAt: string | null }>>;
  storeDocumentMark: (kind: DocumentMarkKind, image: string | null, updatedAt: string) => Promise<void>;
  getPlatform: () => string;
  listProducts: () => Promise<Product[]>;
  saveProduct: (draft: ProductDraft) => Promise<Product[]>;
  deleteProduct: (id: number) => Promise<Product[]>;
  updateProductDetails: (id: number, draft: ProductDetailsDraft) => Promise<Product[]>;
  listInitialStocks: () => Promise<InitialStockItem[]>;
  correctInitialStock: (draft: InitialStockCorrectionDraft) => Promise<InitialStockItem[]>;
  listServices: () => Promise<Service[]>;
  saveService: (draft: ServiceDraft) => Promise<Service[]>;
  listCybercafeTariffs: () => Promise<CybercafeTariff[]>;
  saveCybercafeTariff: (draft: CybercafeTariffDraft) => Promise<CybercafeTariff[]>;
  listCybercafeSales: () => Promise<CybercafeSale[]>;
  createCybercafeSale: (draft: CybercafeSaleDraft) => Promise<CybercafeSale[]>;
  listMikhmonSales: () => Promise<MikhmonSale[]>;
  importMikhmonCsv: (fileName: string, content: string) => Promise<MikhmonImportSummary>;
  listSales: () => Promise<SaleRecord[]>;
  createSale: (draft: SaleDraft) => Promise<SaleRecord[]>;
  cancelSale: (saleId: number, reason: string) => Promise<SaleDetail | null>;
  getSaleDetail: (saleId: number) => Promise<SaleDetail | null>;
  listDebtPayments: () => Promise<DebtPayment[]>;
  createDebtPayment: (draft: DebtPaymentDraft) => Promise<DebtPayment[]>;
  listPurchaseOrders: () => Promise<PurchaseOrder[]>;
  savePurchaseOrder: (draft: PurchaseOrderDraft) => Promise<PurchaseOrder[]>;
  setPurchaseOrderStatus: (orderId: number, status: PurchaseOrderStatus) => Promise<PurchaseOrder[]>;
  deletePurchaseOrder: (orderId: number) => Promise<PurchaseOrder[]>;
  receivePurchaseOrder: (draft: PurchaseOrderReceiptDraft) => Promise<PurchaseOrder[]>;
  savePurchaseOrderQuote: (draft: PurchaseOrderQuoteDraft) => Promise<PurchaseOrder[]>;
  addPurchaseOrderFile: (draft: PurchaseOrderFileDraft) => Promise<PurchaseOrder[]>;
  deletePurchaseOrderFile: (fileId: number) => Promise<PurchaseOrder[]>;
  /** False when the file is not on this PC yet (it has to be downloaded first). */
  openPurchaseOrderFile: (storagePath: string) => Promise<boolean>;
  storePurchaseOrderFile: (storagePath: string, bytes: Uint8Array) => Promise<void>;
  readPurchaseOrderFile: (storagePath: string) => Promise<Uint8Array | null>;
  listPurchaseOrderFileTransfers: () => Promise<PurchaseOrderFileTransfer[]>;
  finishPurchaseOrderFileTransfer: (storagePath: string, action: PurchaseOrderFileTransfer["action"]) => Promise<void>;
  printSaleInvoice: (saleId: number, signed: boolean) => Promise<boolean>;
  exportSalePdf: (saleId: number, signed: boolean) => Promise<string | null>;
  printSaleReceipt: (saleId: number) => Promise<boolean>;
  exportSaleReceiptPdf: (saleId: number) => Promise<string | null>;
  exportExpenseReportPdf: (html: string, fileName: string) => Promise<string | null>;
  exportReplenishmentTemplateCsv: () => Promise<string | null>;
  exportReplenishmentHistoryCsv: () => Promise<string | null>;
  importReplenishmentCsv: () => Promise<ReplenishmentImportSummary | null>;
  getSupplyHistory: () => Promise<SupplyHistoryItem[]>;
  getActivityHistory: () => Promise<ActivityHistoryItem[]>;
  pruneActivityHistory: (months: number | "all") => Promise<number>;
  listExpenses: () => Promise<ExpenseItem[]>;
  saveExpense: (draft: ExpenseDraft) => Promise<ExpenseItem[]>;
  getDashboardMetrics: () => Promise<DashboardMetrics>;
  listClients: () => Promise<Client[]>;
  saveClient: (draft: ClientDraft) => Promise<Client[]>;
  deleteClient: (id: number) => Promise<Client[]>;
  listUsers: () => Promise<AppUser[]>;
  saveUser: (draft: UserDraft) => Promise<AppUser[]>;
  linkCloudUserProfile: (draft: CloudDesktopSessionDraft) => Promise<AppUser[]>;
  authenticateUser: (draft: LoginDraft) => Promise<AppUser | null>;
  cacheCloudAuthenticatedUser: (draft: CloudDesktopSessionDraft) => Promise<AppUser>;
  getCurrentSyncCredentials: () => Promise<DesktopSyncCredentials>;
  restoreUserSession: (userId: number) => Promise<AppUser | null>;
  logoutUser: () => Promise<void>;
  changeUserPassword: (draft: PasswordChangeDraft) => Promise<AppUser[]>;
  setUserActive: (userId: number, active: boolean) => Promise<AppUser[]>;
  updateUserRole: (userId: number, role: UserRole) => Promise<AppUser[]>;
  refreshUserAccess: (userId: number) => Promise<AppUser[]>;
  deleteUser: (userId: number) => Promise<AppUser[]>;
  getCurrentStock: () => Promise<StockRow[]>;
  getInvoiceSeriesInfo: () => Promise<InvoiceSeriesInfo>;
  advanceInvoiceSeries: () => Promise<InvoiceSeriesInfo>;
  setDeviceCode: (code: string) => Promise<InvoiceSeriesInfo>;
  resetInventoryCycle: () => Promise<void>;
  getSyncStatus: () => Promise<SyncStatus>;
  setInternetReachable: (reachable: boolean) => Promise<void>;
  getPendingSyncOverview: () => Promise<SyncPendingOverview>;
  getSyncConflictPreview: () => Promise<SyncConflictPreview>;
  exportSyncSnapshot: () => Promise<SyncSnapshot>;
  rowSyncGetState: () => Promise<{ deviceCode: string | null; deviceId: string; deviceLabel: string; cursor: number }>;
  rowSyncCollect: () => Promise<import("./lib/row-sync-schema").RowSyncLocalChanges>;
  rowSyncApply: (changes: import("./lib/row-sync-schema").RowSyncPulledChanges) => Promise<import("./lib/row-sync-schema").RowSyncApplyResult>;
  rowSyncMarkPushed: (pushed: Record<string, import("./lib/row-sync-schema").RowSyncPushedRow[]>, tombstoneIds: number[]) => Promise<void>;
  rowSyncFinish: (syncedAt: string) => Promise<SyncStatus>;
  importSyncSnapshot: (snapshot: SyncSnapshot) => Promise<void>;
  markSyncComplete: (syncedAt?: string | null) => Promise<void>;
  markSyncBucketsComplete: (tables: string[], syncedAt?: string | null) => Promise<void>;
  createBackup: () => Promise<string | null>;
  /** cloudConfigured: old backups without sync identity would then double every stock. */
  restoreBackup: (cloudConfigured: boolean) => Promise<string | null>;
  getBackupFolderStatus: () => Promise<BackupFolderStatus>;
  /** Null when the choice was cancelled. */
  chooseBackupFolder: () => Promise<BackupFolderStatus | null>;
  copyToBackupFolder: () => Promise<BackupFolderStatus>;
};
