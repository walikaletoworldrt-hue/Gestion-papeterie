import { useState } from "react";
import { backupAlert, cloudFolderName } from "../lib/backup-folder";
import { repository } from "../lib/repository";
import type { BackupFolderStatus } from "../types";

/** Super admin, PC only: folder where this PC copies its data every day. */
export function BackupFolderPanel({
  status,
  onStatusChange,
  showToast,
}: {
  status: BackupFolderStatus | null;
  onStatusChange: (status: BackupFolderStatus) => void;
  showToast: (tone: "success" | "error" | "info", message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  const cloud = status.folder ? cloudFolderName(status.folder) : null;
  const alert = status.folder ? backupAlert(status) : null;

  async function run(work: () => Promise<BackupFolderStatus | null>, done: string) {
    setBusy(true);
    try {
      const next = await work();
      if (!next) return;
      onStatusChange(next);
      if (next.lastError) showToast("error", next.lastError);
      else showToast("success", done);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Copie impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel-card backup-folder">
      <div className="panel-header">
        <h2>Copie de sécurité de ce PC</h2>
      </div>
      <p className="orders-help">
        Choisissez un dossier MEGA ou OneDrive de ce PC. L'application y copie les données chaque jour, toute seule. Les 30 derniers jours sont
        gardés. Ce choix se fait sur chaque PC.
      </p>
      {status.folder ? (
        <>
          <p className="backup-folder-path">
            <strong>{cloud ? `Dossier ${cloud}` : "Dossier choisi"}</strong>
            <span>{status.folder}</span>
          </p>
          {!cloud ? (
            <p className="orders-help">Vérifiez que ce dossier est bien envoyé sur Internet par MEGA ou OneDrive. Sinon la copie reste sur ce PC.</p>
          ) : null}
          <p className="backup-folder-last">
            Dernière copie : {status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "aucune"}
          </p>
          {status.lastError ? <p className="error-text">{status.lastError}</p> : alert ? <p className="error-text">{alert}</p> : null}
        </>
      ) : null}
      <div className="orders-row-actions">
        <button
          className={status.folder ? "ghost-btn muted" : "primary-btn"}
          type="button"
          disabled={busy}
          onClick={() => void run(() => repository.chooseBackupFolder(), "Dossier enregistré, première copie faite.")}
        >
          {status.folder ? "Changer de dossier" : "Choisir un dossier"}
        </button>
        {status.folder ? (
          <button className="primary-btn" type="button" disabled={busy} onClick={() => void run(() => repository.copyToBackupFolder(), "Copie faite.")}>
            {busy ? "Copie..." : "Copier maintenant"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
