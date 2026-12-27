import type { BackupFolderStatus } from "../types";

/** No copy for this long: a message appears on the dashboard. */
export const BACKUP_ALERT_DAYS = 3;

/** Name of the online storage that sends this folder to the Internet, when the path shows it. */
export function cloudFolderName(folder: string): string | null {
  const parts = folder.split(/[\\/]/).map((part) => part.trim().toLowerCase());
  if (parts.some((part) => /^mega( ?sync)?$/.test(part))) return "MEGA";
  if (parts.some((part) => /^onedrive( - .+)?$/.test(part))) return "OneDrive";
  return null;
}

/** Null when all is well. */
export function backupAlert(status: BackupFolderStatus | null, now = Date.now()): string | null {
  if (!status) return null;
  if (!status.folder) return "Ce PC n'a pas encore de copie de sécurité dans MEGA ou OneDrive.";
  const last = status.lastSuccessAt ? Date.parse(status.lastSuccessAt) : NaN;
  if (Number.isNaN(last)) return "La copie de sécurité n'a pas encore réussi. Vérifiez le dossier choisi.";
  const days = Math.floor((now - last) / 86_400_000);
  if (days < BACKUP_ALERT_DAYS) return null;
  return `Aucune copie de sécurité depuis ${days} jours. Vérifiez le dossier choisi.`;
}
