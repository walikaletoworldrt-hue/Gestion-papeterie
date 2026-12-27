import fs from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { LocalDatabase } from "./database";
import type { FullBackup } from "./full-backup";
import {
  copyToBackupFolder,
  BACKUP_SUBFOLDER,
  decodeBackup,
  readBackupFolderSettings,
  saveBackupFolderSettings,
  suggestBackupFolder,
  useBackupFolder,
  type BackupFolderSettings,
} from "./backup-folder";
import { buildInvoiceHtml } from "./invoice-template";
import { COMPANY_NAME } from "../src/lib/company";
import { normalizeWhatsappNumber, whatsappUrl } from "../src/lib/whatsapp";
import type { BackupFolderStatus, ClientDocumentProfileDraft, DocumentCurrency, DocumentMarkKind, ProformaDraft, SyncSnapshot } from "../src/types";
import type { RowSyncPulledChanges, RowSyncPushedRow } from "../src/lib/row-sync-schema";
import type {
  ClientDraft,
  CybercafeSaleDraft,
  CybercafeTariffDraft,
  MikhmonImportSummary,
  CloudDesktopSessionDraft,
  ExpenseDraft,
  LoginDraft,
  PasswordChangeDraft,
  InitialStockCorrectionDraft,
  ProductDetailsDraft,
  ProductDraft,
  SaleDraft,
  DebtPaymentDraft,
  PurchaseOrderDraft,
  PurchaseOrderFileDraft,
  PurchaseOrderFileTransfer,
  PurchaseOrderQuoteDraft,
  PurchaseOrderReceiptDraft,
  PurchaseOrderStatus,
  ServiceDraft,
  UserDraft,
  UserRole,
} from "../src/types";

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const RECEIPT_PAGE_WIDTH_MICRONS = 80000;
let database: LocalDatabase;
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
// 1: rows without sync identity (up to 1.11). 2: complete rows, safe to sync after a restore.
const BACKUP_SCHEMA_VERSION = 2;
const FOLDER_COPY_EVERY_MS = 2 * 60 * 60_000;

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
}

function getAppRoot() {
  return app.isPackaged ? app.getAppPath() : path.join(__dirname, "..");
}

/** Stamp on every A4 invoice; signature only when asked for, and the database only gives it to the super admin. */
function getInvoiceMarks(signed: boolean) {
  const marks = database.getDocumentMarks();
  return { ...marks, signature: signed ? marks.signature : null };
}

function registerIpc() {
  ipcMain.handle("proformas:list", () => database.listProformas());
  ipcMain.handle("sales:invoice-currency", (_event, saleId: number, currency: DocumentCurrency, rate: number | null) =>
    database.setSaleInvoiceCurrency(saleId, currency, rate)
  );
  ipcMain.handle("client-docs:list", () => database.listClientDocumentProfiles());
  ipcMain.handle("client-docs:save", (_event, draft: ClientDocumentProfileDraft) => database.saveClientDocumentProfile(draft));
  ipcMain.handle("client-docs:delete", (_event, id: number) => database.deleteClientDocumentProfile(id));
  ipcMain.handle("proformas:save", (_event, draft: ProformaDraft) => database.saveProforma(draft));
  ipcMain.handle("proformas:delete", (_event, ids: number[]) => database.deleteProformas(ids));
  ipcMain.handle("marks:get", () => database.getDocumentMarks());
  ipcMain.handle("marks:save", (_event, kind: DocumentMarkKind, image: string | null) => database.saveDocumentMark(kind, image));
  ipcMain.handle("marks:to-send", () => database.listDocumentMarksToSend());
  ipcMain.handle("marks:sent", (_event, kind: DocumentMarkKind, changedAt: string, updatedAt: string) =>
    database.finishDocumentMarkSend(kind, changedAt, updatedAt)
  );
  ipcMain.handle("marks:versions", () => database.listDocumentMarkVersions());
  ipcMain.handle("marks:store", (_event, kind: DocumentMarkKind, image: string | null, updatedAt: string) =>
    database.storeDocumentMark(kind, image, updatedAt)
  );
  ipcMain.handle("inventory:list", () => database.listProducts());
  ipcMain.handle("inventory:save", (_event, draft: ProductDraft) => database.saveProduct(draft));
  ipcMain.handle("inventory:delete", (_event, id: number) => database.deleteProduct(id));
  ipcMain.handle("inventory:update-details", (_event, id: number, draft: ProductDetailsDraft) =>
    database.updateProductDetails(id, draft)
  );
  ipcMain.handle("initial-stock:list", () => database.listInitialStocks());
  ipcMain.handle("initial-stock:correct", (_event, draft: InitialStockCorrectionDraft) => database.correctInitialStock(draft));
  ipcMain.handle("services:list", () => database.listServices());
  ipcMain.handle("services:save", (_event, draft: ServiceDraft) => database.saveService(draft));
  ipcMain.handle("cybercafe:tariffs:list", () => database.listCybercafeTariffs());
  ipcMain.handle("cybercafe:tariffs:save", (_event, draft: CybercafeTariffDraft) => database.saveCybercafeTariff(draft));
  ipcMain.handle("cybercafe:sales:list", () => database.listCybercafeSales());
  ipcMain.handle("cybercafe:sales:create", (_event, draft: CybercafeSaleDraft) => database.createCybercafeSale(draft));
  ipcMain.handle("cybercafe:mikhmon:list", () => database.listMikhmonSales());
  ipcMain.handle("cybercafe:mikhmon:import", (_event, fileName: string, content: string): MikhmonImportSummary => database.importMikhmonCsv(fileName, content));
  ipcMain.handle("inventory:reset-cycle", () => database.resetInventoryCycle());
  ipcMain.handle("sales:list", () => database.listSales());
  ipcMain.handle("sales:create", (_event, draft: SaleDraft) => database.createSale(draft));
  ipcMain.handle("sales:cancel", (_event, saleId: number, reason: string) => database.cancelSale(saleId, reason));
  ipcMain.handle("sales:invoice-series", () => database.getInvoiceSeriesInfo());
  ipcMain.handle("sales:advance-series", () => database.advanceInvoiceSeries());
  ipcMain.handle("sales:set-device-code", (_event, code: string) => database.setDeviceCode(code));
  ipcMain.handle("sales:detail", (_event, saleId: number) => database.getSaleDetail(saleId));
  ipcMain.handle("debts:payments", () => database.listDebtPayments());
  ipcMain.handle("debts:pay", (_event, draft: DebtPaymentDraft) => database.createDebtPayment(draft));
  ipcMain.handle("orders:list", () => database.listPurchaseOrders());
  ipcMain.handle("orders:save", (_event, draft: PurchaseOrderDraft) => database.savePurchaseOrder(draft));
  ipcMain.handle("orders:status", (_event, orderId: number, status: PurchaseOrderStatus) => database.setPurchaseOrderStatus(orderId, status));
  ipcMain.handle("orders:delete", (_event, orderId: number) => database.deletePurchaseOrder(orderId));
  ipcMain.handle("orders:receive", (_event, draft: PurchaseOrderReceiptDraft) => database.receivePurchaseOrder(draft));
  ipcMain.handle("orders:quote", (_event, draft: PurchaseOrderQuoteDraft) => database.savePurchaseOrderQuote(draft));
  ipcMain.handle("orders:file-add", (_event, draft: PurchaseOrderFileDraft) => database.addPurchaseOrderFile(draft));
  ipcMain.handle("orders:file-delete", (_event, fileId: number) => database.deletePurchaseOrderFile(fileId));
  ipcMain.handle("orders:file-open", async (_event, storagePath: string) => {
    const filePath = database.getPurchaseOrderFilePath(storagePath);
    if (!filePath) return false;
    const problem = await shell.openPath(filePath);
    // No program for this kind of file: show it in its folder instead.
    if (problem) shell.showItemInFolder(filePath);
    return true;
  });
  ipcMain.handle("orders:file-store", (_event, storagePath: string, bytes: Uint8Array) => database.storePurchaseOrderFile(storagePath, bytes));
  ipcMain.handle("orders:file-read", (_event, storagePath: string) => database.readPurchaseOrderFile(storagePath));
  ipcMain.handle("orders:file-transfers", () => database.listPurchaseOrderFileTransfers());
  ipcMain.handle("orders:file-transfer-done", (_event, storagePath: string, action: PurchaseOrderFileTransfer["action"]) =>
    database.finishPurchaseOrderFileTransfer(storagePath, action)
  );
  ipcMain.handle("sales:print", async (_event, saleId: number, signed?: boolean) => {
    try {
      const sale = database.getSaleDetail(saleId);
      if (!sale) {
        return false;
      }

      await createDocumentWindow(buildInvoiceHtml(sale, getAppRoot(), { interactive: true, marks: getInvoiceMarks(Boolean(signed)), info: database.getCompanyInfoFor(sale.clientName) }), {
        show: true,
        title: `Facture ${sale.reference}`,
      });
      return true;
    } catch (error) {
      console.error("sales:print failed", error);
      return false;
    }
  });
  ipcMain.handle("sales:print-receipt", async (_event, saleId: number) => {
    try {
      const sale = database.getSaleDetail(saleId);
      if (!sale) {
        return false;
      }

      await createDocumentWindow(buildInvoiceHtml(sale, getAppRoot(), { interactive: true, format: "receipt80mm", info: database.getCompanyInfoFor(sale.clientName) }), {
        show: true,
        title: `Ticket ${sale.reference}`,
        width: 420,
        height: 960,
      });
      return true;
    } catch (error) {
      console.error("sales:print-receipt failed", error);
      return false;
    }
  });
  ipcMain.handle("sales:export-pdf", async (_event, saleId: number, signed?: boolean) => {
    try {
      const sale = database.getSaleDetail(saleId);
      if (!sale) {
        return null;
      }

      const downloadsPath = app.getPath("downloads");
      const baseFilePath = path.join(downloadsPath, `${sale.reference}.pdf`);
      const filePath = await getAvailablePdfPath(baseFilePath);

      const win = await createDocumentWindow(buildInvoiceHtml(sale, getAppRoot(), { marks: getInvoiceMarks(Boolean(signed)), info: database.getCompanyInfoFor(sale.clientName) }));

      try {
        await waitForWindowReady(win);
        const pdf = await win.webContents.printToPDF({
          printBackground: true,
          // Electron reads PDF margins in inches (0.2 in = about 20 px).
          margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 },
          pageSize: "A4",
        });
        await fs.writeFile(filePath, pdf);
        shell.showItemInFolder(filePath);
        return filePath;
      } finally {
        if (!win.isDestroyed()) {
          win.close();
        }
      }
    } catch (error) {
      console.error("sales:export-pdf failed", error);
      return null;
    }
  });
  ipcMain.handle("sales:export-receipt-pdf", async (_event, saleId: number) => {
    try {
      const sale = database.getSaleDetail(saleId);
      if (!sale) {
        return null;
      }

      const downloadsPath = app.getPath("downloads");
      const baseFilePath = path.join(downloadsPath, `${sale.reference}-ticket-80mm.pdf`);
      const filePath = await getAvailablePdfPath(baseFilePath);
      const estimatedHeight = Math.max(180000, 115000 + sale.items.length * 14000);
      const win = await createDocumentWindow(buildInvoiceHtml(sale, getAppRoot(), { format: "receipt80mm", info: database.getCompanyInfoFor(sale.clientName) }), {
        width: 420,
        height: 960,
      });

      try {
        await waitForWindowReady(win);
        const pdf = await win.webContents.printToPDF({
          printBackground: true,
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          pageSize: { width: RECEIPT_PAGE_WIDTH_MICRONS, height: estimatedHeight },
          preferCSSPageSize: true,
        });
        await fs.writeFile(filePath, pdf);
        shell.showItemInFolder(filePath);
        return filePath;
      } finally {
        if (!win.isDestroyed()) {
          win.close();
        }
      }
    } catch (error) {
      console.error("sales:export-receipt-pdf failed", error);
      return null;
    }
  });
  ipcMain.handle("reports:export-expense-pdf", async (_event, html: string, fileName: string) => {
    try {
      const downloadsPath = app.getPath("downloads");
      const sanitizedName = (fileName || "rapport-financier")
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
        .trim();
      const baseFilePath = path.join(downloadsPath, `${sanitizedName || "rapport-financier"}.pdf`);
      const filePath = await getAvailablePdfPath(baseFilePath);
      const win = await createDocumentWindow(html, {
        width: 1240,
        height: 1600,
        title: "Rapport financier",
      });

      try {
        await waitForWindowReady(win);
        const pdf = await win.webContents.printToPDF({
          printBackground: true,
          // Electron reads PDF margins in inches (0.17 in = about 16 px).
          margins: { top: 0.17, bottom: 0.17, left: 0.17, right: 0.17 },
          pageSize: "A4",
          preferCSSPageSize: true,
        });
        await fs.writeFile(filePath, pdf);
        shell.showItemInFolder(filePath);
        return filePath;
      } finally {
        if (!win.isDestroyed()) {
          win.close();
        }
      }
    } catch (error) {
      console.error("reports:export-expense-pdf failed", error);
      return null;
    }
  });
  ipcMain.handle("history:supply", () => database.getSupplyHistory());
  ipcMain.handle("history:activity", () => database.getActivityHistory());
  ipcMain.handle("history:prune", (_event, months: number | "all") => database.pruneActivityHistory(months));
  ipcMain.handle("expenses:list", () => database.listExpenses());
  ipcMain.handle("expenses:save", (_event, draft: ExpenseDraft) => database.saveExpense(draft));
  ipcMain.handle("dashboard:metrics", () => database.getDashboardMetrics());
  ipcMain.handle("clients:list", () => database.listClients());
  ipcMain.handle("clients:save", (_event, draft: ClientDraft) => database.saveClient(draft));
  ipcMain.handle("clients:delete", (_event, id: number) => database.deleteClient(id));
  ipcMain.handle("users:list", () => database.listUsers());
  ipcMain.handle("users:save", (_event, draft: UserDraft) => database.saveUser(draft));
  ipcMain.handle("users:link-cloud-profile", (_event, draft: CloudDesktopSessionDraft) =>
    database.linkCloudUserProfile(draft)
  );
  ipcMain.handle("users:authenticate", (_event, draft: LoginDraft) => database.authenticateUser(draft));
  ipcMain.handle("users:cache-cloud-auth", (_event, draft: CloudDesktopSessionDraft) =>
    database.cacheCloudAuthenticatedUser(draft)
  );
  ipcMain.handle("users:get-sync-credentials", () => database.getCurrentSyncCredentials());
  ipcMain.handle("users:restore-session", (_event, userId: number) => database.restoreUserSession(userId));
  ipcMain.handle("whatsapp:open", (_event, number: string | null, message: string) =>
    // The address is built here: the page can only open WhatsApp, nothing else.
    shell.openExternal(whatsappUrl(number ? normalizeWhatsappNumber(`+${number}`) : null, String(message)))
  );
  ipcMain.handle("users:logout", () => {
    database.logoutUser();
  });
  ipcMain.handle("users:change-password", (_event, draft: PasswordChangeDraft) => database.changeUserPassword(draft));
  ipcMain.handle("users:set-active", (_event, userId: number, active: boolean) => database.setUserActive(userId, active));
  ipcMain.handle("users:update-role", (_event, userId: number, role: UserRole) =>
    database.updateUserRole(userId, role)
  );
  ipcMain.handle("users:refresh-access", (_event, userId: number) => database.refreshUserAccess(userId));
  ipcMain.handle("users:delete", (_event, userId: number) => database.deleteUser(userId));
  ipcMain.handle("stock:current", () => database.getCurrentStock());
  ipcMain.handle("sync:status", () => database.getSyncStatus());
  ipcMain.handle("sync:set-internet-reachable", (_event, reachable: boolean) => database.setInternetReachable(Boolean(reachable)));
  ipcMain.handle("sync:pending-overview", () => database.getPendingSyncOverview());
  ipcMain.handle("sync:snapshot", () => database.exportSyncSnapshot({ includeSyncSecrets: true }));
  ipcMain.handle("row-sync:state", () => database.rowSyncGetState());
  ipcMain.handle("row-sync:collect", () => database.rowSyncCollect());
  ipcMain.handle("row-sync:apply", (_event, changes: RowSyncPulledChanges) => database.rowSyncApply(changes));
  ipcMain.handle("row-sync:mark-pushed", (_event, pushed: Record<string, RowSyncPushedRow[]>, tombstoneIds: number[]) =>
    database.rowSyncMarkPushed(pushed, tombstoneIds)
  );
  ipcMain.handle("row-sync:finish", (_event, syncedAt: string) => database.rowSyncFinish(syncedAt));
  ipcMain.handle("sync:import", (_event, snapshot) => {
    database.importSyncSnapshot(snapshot);
  });
  ipcMain.handle("sync:complete", (_event, syncedAt?: string | null) => {
    database.markSyncComplete(syncedAt ?? undefined);
  });
  ipcMain.handle("sync:complete-buckets", (_event, tables: string[], syncedAt?: string | null) => {
    database.markSyncBucketsComplete(tables, syncedAt ?? undefined);
  });
  ipcMain.handle("replenishments:template-export", async () => exportReplenishmentTemplateCsv());
  ipcMain.handle("replenishments:history-export", async () => exportReplenishmentHistoryCsv());
  ipcMain.handle("replenishments:import", async () => importReplenishmentCsv());
  ipcMain.handle("backup:create", async () => createManualBackup());
  ipcMain.handle("backup:restore", async (_event, cloudConfigured: boolean) => restoreBackupFromDialog(cloudConfigured !== false));
  ipcMain.handle("backup:folder-status", () => {
    database.requireBackupAccess();
    return folderStatus(readBackupFolderSettings(backupFolderSettingsFile()));
  });
  ipcMain.handle("backup:folder-choose", async () => chooseBackupFolder());
  ipcMain.handle("backup:folder-copy", () => {
    database.requireBackupAccess();
    return folderStatus(runFolderBackup());
  });
}

type BackupPayload = {
  app: "walikale-papeterie";
  schemaVersion: number;
  createdAt: string;
  appVersion: string;
  lastSyncedAt: string | null;
  /** Version 1 only. */
  snapshot?: SyncSnapshot;
  data?: FullBackup;
};

function backupFolderSettingsFile() {
  return path.join(app.getPath("userData"), "backup-folder.json");
}

function folderStatus({ folder, lastSuccessAt, lastError }: BackupFolderSettings): BackupFolderStatus {
  return { folder, lastSuccessAt, lastError };
}

/** Never throws: a folder problem must not stop the application. The error is kept and shown. */
function runFolderBackup(): BackupFolderSettings {
  const settings = readBackupFolderSettings(backupFolderSettingsFile());
  if (!settings.folder) return settings;
  try {
    const { data, ...header } = buildBackupPayload();
    const next = copyToBackupFolder(settings, {
      ...database.getBackupIdentity(),
      data,
      build: (dataJson) => `${JSON.stringify(header).slice(0, -1)},"data":${dataJson}}`,
    });
    saveBackupFolderSettings(backupFolderSettingsFile(), next);
    return next;
  } catch (error) {
    console.error("Folder backup failed", error);
    return { ...settings, lastError: error instanceof Error ? error.message : "Copie impossible." };
  }
}

async function chooseBackupFolder(): Promise<BackupFolderStatus | null> {
  database.requireRestoreAccess("Seul le super administrateur peut choisir le dossier des copies.");
  const current = readBackupFolderSettings(backupFolderSettingsFile()).folder;
  const options: Electron.OpenDialogOptions = {
    title: "Choisir le dossier MEGA ou OneDrive",
    buttonLabel: "Choisir ce dossier",
    defaultPath:
      current ?? suggestBackupFolder(app.getPath("home"), app.getPath("documents"), process.env.OneDrive) ?? app.getPath("documents"),
    properties: ["openDirectory", "createDirectory"],
  };
  const owner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? null;
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return null;

  // The person may have been logged out while the window was open.
  database.requireRestoreAccess("Seul le super administrateur peut choisir le dossier des copies.");
  // Choosing the folder made by the application itself: use its parent, not a folder inside it.
  const chosen = result.filePaths[0];
  const folder = path.basename(chosen) === BACKUP_SUBFOLDER ? path.dirname(chosen) : chosen;
  if (folder !== current) saveBackupFolderSettings(backupFolderSettingsFile(), useBackupFolder(folder));
  return folderStatus(runFolderBackup());
}

function getBackupRootDir() {
  return path.join(app.getPath("documents"), "Walikale Papeterie", "Backups");
}

async function ensureBackupDir(type: "Auto" | "Manual") {
  const dir = path.join(getBackupRootDir(), type);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function buildBackupPayload(): BackupPayload {
  const status = database.getSyncStatus();
  return {
    app: "walikale-papeterie",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    lastSyncedAt: status.lastSyncedAt,
    data: database.exportFullBackup(),
  };
}

async function writeBackupFile(targetPath: string) {
  const payload = buildBackupPayload();
  await fs.writeFile(targetPath, JSON.stringify(payload), "utf-8");
  return targetPath;
}

/** The date at the end of the name, whatever the reason of the backup. */
function backupTime(fileName: string) {
  return /\d{4}-\d{2}-\d{2}T[\d-]+Z/.exec(fileName)?.[0] ?? "";
}

async function pruneOldAutomaticBackups(limit = 15) {
  const autoDir = await ensureBackupDir("Auto");
  const entries = await fs.readdir(autoDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort((left, right) => backupTime(right).localeCompare(backupTime(left), "en"));

  const overflow = files.slice(limit);
  await Promise.all(overflow.map((file) => fs.unlink(path.join(autoDir, file)).catch(() => {})));
}

async function createAutomaticBackup(reason: "startup" | "before-restore") {
  const autoDir = await ensureBackupDir("Auto");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const targetPath = path.join(autoDir, `walikale-auto-${reason}-${timestamp}.json`);
  await writeBackupFile(targetPath);
  await pruneOldAutomaticBackups();
  return targetPath;
}

async function createManualBackup() {
  database.requireBackupAccess();
  const manualDir = await ensureBackupDir("Manual");
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const defaultPath = path.join(manualDir, `walikale-backup-${timestamp}.json`);
  const dialogOwner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? null;
  const result = dialogOwner
    ? await dialog.showSaveDialog(dialogOwner, {
        title: `Sauvegarder les donnees de ${COMPANY_NAME}`,
        defaultPath,
        filters: [{ name: "Sauvegarde Walikale", extensions: ["json"] }],
      })
    : await dialog.showSaveDialog({
        title: `Sauvegarder les donnees de ${COMPANY_NAME}`,
        defaultPath,
        filters: [{ name: "Sauvegarde Walikale", extensions: ["json"] }],
      });

  if (result.canceled || !result.filePath) {
    return null;
  }

  return writeBackupFile(result.filePath);
}

async function restoreBackupFromDialog(cloudConfigured: boolean) {
  database.requireRestoreAccess();
  const copies = path.join(readBackupFolderSettings(backupFolderSettingsFile()).folder ?? "", BACKUP_SUBFOLDER);
  const hasCopies = path.isAbsolute(copies) && (await fs.stat(copies).then((stat) => stat.isDirectory(), () => false));
  const backupDir = hasCopies ? copies : await ensureBackupDir("Manual");
  const dialogOwner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? null;
  const result = dialogOwner
    ? await dialog.showOpenDialog(dialogOwner, {
        title: `Restaurer une sauvegarde ${COMPANY_NAME}`,
        defaultPath: backupDir,
        properties: ["openFile"],
        filters: [{ name: "Sauvegarde Walikale", extensions: ["json", "gz"] }],
      })
    : await dialog.showOpenDialog({
        title: `Restaurer une sauvegarde ${COMPANY_NAME}`,
        defaultPath: backupDir,
        properties: ["openFile"],
        filters: [{ name: "Sauvegarde Walikale", extensions: ["json", "gz"] }],
      });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const filePath = result.filePaths[0];
  const content = await fs.readFile(filePath);
  let payload: Partial<BackupPayload>;
  try {
    payload = JSON.parse(decodeBackup(content)) as Partial<BackupPayload>;
  } catch {
    throw new Error("Ce fichier est abime ou n'est pas une sauvegarde. Rien n'a ete change.");
  }

  if (payload.app !== "walikale-papeterie" || (!payload.snapshot && !payload.data)) {
    throw new Error(`Ce fichier n'est pas une sauvegarde valide de ${COMPANY_NAME}.`);
  }
  if (Number(payload.schemaVersion) > BACKUP_SCHEMA_VERSION) {
    throw new Error("Cette sauvegarde vient d'une version plus recente. Installez d'abord la derniere version de l'application.");
  }
  if (!payload.data && cloudConfigured) {
    throw new Error(
      "Cette ancienne sauvegarde ferait compter le stock et les ventes en double. Rien n'a ete change. Choisissez une sauvegarde plus recente, ou utilisez Synchroniser."
    );
  }

  // The person may have been logged out while the window was open.
  database.requireRestoreAccess();
  // The present data are kept too: a wrong choice can be repaired.
  await createAutomaticBackup("before-restore");
  if (payload.data) {
    database.restoreFullBackup(payload.data);
  } else {
    database.importSyncSnapshot(payload.snapshot as SyncSnapshot);
    database.logoutUser();
  }
  database.markSyncComplete(payload.lastSyncedAt ?? undefined);
  return filePath;
}

function escapeCsvCell(value: string | number) {
  const text = String(value ?? "");
  if (/[",\n;]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }

  return text;
}

function parseCsvLine(line: string) {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      result.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  result.push(current);
  return result.map((cell) => cell.trim());
}

function buildReplenishmentTemplateCsvContent() {
  const rows = [
    ["product_code", "product_name", "quantity", "purchase_price", "selling_price", "supplier", "lot_number", "transport_total"],
    ["PAP-PAP-001", "Classeur", "10", "4.2", "6", "Papeterie Kivu", "LOT-AOUT-001", "35000"],
  ];
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

function buildReplenishmentHistoryCsvContent() {
  const rows = database
    .getSupplyHistory()
    .filter((item) => item.movementType === "reapprovisionnement")
    .map((item) => [item.date, item.product, item.quantity, item.purchasePrice, item.sellingPrice, item.supplier, item.lotNumber ?? "", item.transportTotal ?? 0, item.amount]);
  const header = ["date", "product_name", "quantity", "purchase_price", "selling_price", "supplier", "lot_number", "transport_total", "amount"];
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

async function saveCsvThroughDialog(defaultFileName: string, title: string, content: string) {
  const downloadsPath = app.getPath("downloads");
  const defaultPath = path.join(downloadsPath, defaultFileName);
  const dialogOwner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? null;
  const result = dialogOwner
    ? await dialog.showSaveDialog(dialogOwner, {
        title,
        defaultPath,
        filters: [{ name: "Fichier CSV compatible Excel", extensions: ["csv"] }],
      })
    : await dialog.showSaveDialog({
        title,
        defaultPath,
        filters: [{ name: "Fichier CSV compatible Excel", extensions: ["csv"] }],
      });

  if (result.canceled || !result.filePath) {
    return null;
  }

  await fs.writeFile(result.filePath, content, "utf-8");
  shell.showItemInFolder(result.filePath);
  return result.filePath;
}

async function exportReplenishmentTemplateCsv() {
  return saveCsvThroughDialog(
    "modele-approvisionnement.csv",
    "Enregistrer le modele d'approvisionnement",
    buildReplenishmentTemplateCsvContent()
  );
}

async function exportReplenishmentHistoryCsv() {
  return saveCsvThroughDialog(
    "approvisionnements.csv",
    "Exporter les approvisionnements",
    buildReplenishmentHistoryCsvContent()
  );
}

async function importReplenishmentCsv() {
  const downloadsPath = app.getPath("downloads");
  const dialogOwner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? null;
  const result = dialogOwner
    ? await dialog.showOpenDialog(dialogOwner, {
        title: "Importer un fichier d'approvisionnement",
        defaultPath: downloadsPath,
        properties: ["openFile"],
        filters: [{ name: "Fichier CSV compatible Excel", extensions: ["csv"] }],
      })
    : await dialog.showOpenDialog({
        title: "Importer un fichier d'approvisionnement",
        defaultPath: downloadsPath,
        properties: ["openFile"],
        filters: [{ name: "Fichier CSV compatible Excel", extensions: ["csv"] }],
      });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const raw = await fs.readFile(result.filePaths[0], "utf-8");
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length <= 1) {
    throw new Error("Le fichier CSV est vide ou ne contient aucune ligne d'approvisionnement.");
  }

  const rows = lines.slice(1).map((line) => {
    const [productCode = "", productName = "", quantity = "", purchasePrice = "", sellingPrice = "", supplier = "", lotNumber = "", transportTotal = "0"] = parseCsvLine(line);
    return {
      productCode,
      productName,
      quantity: Number(quantity),
      purchasePrice: Number(purchasePrice),
      sellingPrice: Number(sellingPrice),
      supplier,
      lotNumber,
      transportTotal: Number(transportTotal),
    };
  });

  return database.importReplenishmentRows(rows);
}

async function createDocumentWindow(
  html: string,
  options?: {
    show?: boolean;
    title?: string;
    width?: number;
    height?: number;
  }
) {
  const tempFile = path.join(
    app.getPath("temp"),
    `walikale-facture-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
  );

  await fs.writeFile(tempFile, html, "utf-8");

  const win = new BrowserWindow({
    width: options?.width ?? 1000,
    height: options?.height ?? 1400,
    show: options?.show ?? false,
    title: options?.title ?? "Document",
    autoHideMenuBar: true,
    parent: mainWindow ?? undefined,
    modal: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on("closed", () => {
    void fs.unlink(tempFile).catch(() => {});
  });

  await win.loadFile(tempFile);
  return win;
}

async function waitForWindowReady(win: BrowserWindow) {
  // loadFile has already resolved, so "did-finish-load" may never fire again even if
  // isLoading() is still true. Wait for the end of loading, but never more than 5 s.
  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        win.webContents.removeListener("did-stop-loading", done);
        resolve();
      };
      const timer = setTimeout(done, 5000);
      win.webContents.once("did-stop-loading", done);
    });
  }

  await new Promise<void>((resolve) => setTimeout(resolve, 250));
}

async function getAvailablePdfPath(initialPath: string) {
  const parsed = path.parse(initialPath);
  let candidate = initialPath;
  let counter = 1;

  while (true) {
    try {
      await fs.access(candidate);
      candidate = path.join(parsed.dir, `${parsed.name}-${counter}${parsed.ext}`);
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

function createWindow() {
  // Sandboxed preloads can't load TypeScript through tsx, so dev also uses the compiled preload.
  const preloadPath = app.isPackaged
    ? path.join(__dirname, "preload.js")
    : path.join(getAppRoot(), "dist-electron", "electron", "preload.js");
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#eef2f7",
    title: COMPANY_NAME,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (isDev) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL as string);
  } else {
    void mainWindow.loadFile(path.join(getAppRoot(), "dist", "index.html"));
  }
}

function focusMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.focus();
}

function closeAllWindows() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
}

app.on("second-instance", () => {
  focusMainWindow();
});

app.whenReady()
  .then(() => {
    database = new LocalDatabase(path.join(app.getPath("userData"), "storage"));
    registerIpc();
    void createAutomaticBackup("startup").catch((error) => {
      console.error("Automatic backup failed", error);
    });
    createWindow();
    runFolderBackup();
    setInterval(runFolderBackup, FOLDER_COPY_EVERY_MS);
  })
  .catch((error) => {
    console.error("Application startup failed", error);
    dialog.showErrorBox(
      "Demarrage impossible",
      error instanceof Error ? error.message : "Une erreur inconnue a empeche le lancement de l'application."
    );
    app.quit();
  });

app.on("before-quit", () => {
  // The sales made since the last copy.
  if (!isQuitting && database) runFolderBackup();
  isQuitting = true;
  closeAllWindows();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && !isQuitting) {
    createWindow();
  }
});
