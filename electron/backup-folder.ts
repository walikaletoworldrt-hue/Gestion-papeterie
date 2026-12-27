import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/** Daily copy in a folder of this PC sent to the Internet by MEGA or OneDrive. The choice belongs to this PC only. */
export type BackupFolderSettings = {
  folder: string | null;
  lastSuccessAt: string | null;
  lastFile: string | null;
  lastError: string | null;
  fingerprint: string | null;
};

export const BACKUP_SUBFOLDER = "Sauvegardes Walikale";
export const DAYS_KEPT = 30;

const EMPTY: BackupFolderSettings = { folder: null, lastSuccessAt: null, lastFile: null, lastError: null, fingerprint: null };

export function readBackupFolderSettings(file: string): BackupFolderSettings {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(file, "utf-8")) as Partial<BackupFolderSettings>) };
  } catch {
    return { ...EMPTY };
  }
}

export function saveBackupFolderSettings(file: string, settings: BackupFolderSettings) {
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), "utf-8");
}

export function useBackupFolder(folder: string | null): BackupFolderSettings {
  return { ...EMPTY, folder };
}

function localDay(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Readable in both forms: plain file (button "Sauvegarder") and compressed file (daily copy). */
export function decodeBackup(content: Buffer): string {
  return (content[0] === 0x1f && content[1] === 0x8b ? zlib.gunzipSync(content) : content).toString("utf-8");
}

/**
 * One file per day and per PC, rewritten during the day. The installation id is in the name: a reinstalled,
 * empty PC can never replace the good copies of the previous installation.
 */
export function copyToBackupFolder(
  settings: BackupFolderSettings,
  source: { deviceCode: string | null; deviceId: string; data: unknown; build: (dataJson: string) => string },
  now = new Date()
): BackupFolderSettings {
  if (!settings.folder) return settings;
  try {
    if (!fs.existsSync(settings.folder)) {
      throw new Error("Le dossier choisi est introuvable. Verifiez que MEGA ou OneDrive est toujours installe, ou choisissez un autre dossier.");
    }
    const dir = path.join(settings.folder, BACKUP_SUBFOLDER);
    fs.mkdirSync(dir, { recursive: true });

    const dataJson = JSON.stringify(source.data);
    const fingerprint = crypto.createHash("sha1").update(dataJson).digest("hex");
    // Nothing changed: no need to use the Internet connection for the same content.
    if (fingerprint === settings.fingerprint && settings.lastFile && fs.existsSync(path.join(dir, settings.lastFile))) {
      return { ...settings, lastSuccessAt: now.toISOString(), lastError: null };
    }

    const shortId = source.deviceId.replace(/[^0-9a-z]/gi, "").slice(0, 6).toLowerCase();
    const name = `Walikale-${source.deviceCode ?? "PC"}-${localDay(now)}-${shortId}.json.gz`;
    const text = source.build(dataJson);
    // "~" files are ignored by MEGA: only the finished copy is sent.
    const temporary = path.join(dir, `~walikale-${shortId}.tmp`);
    try {
      fs.writeFileSync(temporary, zlib.gzipSync(text));
      if (decodeBackup(fs.readFileSync(temporary)) !== text) throw new Error("La copie ecrite est abimee. Verifiez l'espace libre du disque.");
      fs.renameSync(temporary, path.join(dir, name));
    } finally {
      fs.rmSync(temporary, { force: true });
    }

    removeOldCopies(dir, shortId);
    return { ...settings, lastSuccessAt: now.toISOString(), lastFile: name, lastError: null, fingerprint };
  } catch (error) {
    return { ...settings, lastError: error instanceof Error ? error.message : "Copie impossible." };
  }
}

/** Only the copies of this installation: those of the other PCs in the same folder are never touched. */
function removeOldCopies(dir: string, shortId: string) {
  const own = new RegExp(`^Walikale-[A-Z0-9]+-(\\d{4}-\\d{2}-\\d{2})-${shortId}\\.json\\.gz$`);
  fs.readdirSync(dir)
    .map((name) => ({ name, day: own.exec(name)?.[1] }))
    .filter((file): file is { name: string; day: string } => Boolean(file.day))
    .sort((left, right) => right.day.localeCompare(left.day))
    .slice(DAYS_KEPT)
    .forEach((file) => fs.rmSync(path.join(dir, file.name), { force: true }));
}

/** Folder shown first when choosing: MEGA, then OneDrive. */
export function suggestBackupFolder(home: string, documents: string, oneDrive: string | undefined): string | null {
  const candidates = [path.join(documents, "MEGA"), path.join(home, "MEGA"), path.join(home, "Documents", "MEGA"), path.join(documents, "MEGAsync"), path.join(home, "MEGAsync"), oneDrive ?? "", path.join(home, "OneDrive")];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}
