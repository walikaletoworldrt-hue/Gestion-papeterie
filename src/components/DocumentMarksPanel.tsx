import { useState } from "react";
import { DOCUMENT_MARK_LABELS } from "../lib/document-marks";
import { prepareMarkImage } from "../lib/mark-image";
import { repository } from "../lib/repository";
import type { DocumentMarkKind, DocumentMarks } from "../types";

const HELP: Record<DocumentMarkKind, string> = {
  signature: "Sort seulement quand vous, super admin, cochez \"Mettre ma signature\" avant d'imprimer.",
  cachet: "Sort sur tous les bons de commande, les proformas et les factures A4, quel que soit l'utilisateur.",
};

type ConfirmRequest = {
  title: string;
  message: string;
  actionLabel: string;
  tone?: "danger" | "default";
  onConfirm: () => Promise<void> | void;
};

/** Super admin only: the two images printed on purchase orders and A4 invoices. */
export function DocumentMarksPanel({
  marks,
  onMarksChange,
  showToast,
  askConfirmation,
}: {
  marks: DocumentMarks;
  onMarksChange: (marks: DocumentMarks) => void;
  showToast: (tone: "success" | "error" | "info", message: string) => void;
  askConfirmation: (request: ConfirmRequest) => void;
}) {
  // Picture chosen but not saved: shown first, because the background is removed automatically.
  const [drafts, setDrafts] = useState<Partial<Record<DocumentMarkKind, string>>>({});
  const [busy, setBusy] = useState(false);

  function clearDraft(kind: DocumentMarkKind) {
    setDrafts((current) => ({ ...current, [kind]: undefined }));
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible d'enregistrer cette image.");
    } finally {
      setBusy(false);
    }
  }

  const save = (kind: DocumentMarkKind, image: string | null) =>
    run(async () => {
      onMarksChange(await repository.saveDocumentMark(kind, image));
      clearDraft(kind);
      showToast("success", `${DOCUMENT_MARK_LABELS[kind]} : ${image ? "image enregistree" : "image supprimee"}.`);
    });

  function confirmDelete(kind: DocumentMarkKind) {
    askConfirmation({
      title: `Supprimer : ${DOCUMENT_MARK_LABELS[kind].toLowerCase()}`,
      message: "L'image ne sortira plus sur les prochains documents, sur tous les postes. Les documents deja imprimes ne changent pas.",
      actionLabel: "Supprimer",
      tone: "danger",
      onConfirm: () => save(kind, null),
    });
  }

  function choosePhoto(kind: DocumentMarkKind, file: File | undefined) {
    if (!file) return;
    void run(async () => {
      const prepared = await prepareMarkImage(file);
      setDrafts((current) => ({ ...current, [kind]: prepared }));
    });
  }

  return (
    <section className="panel-card">
      <div className="panel-header">
        <h2>Signature et cachet</h2>
      </div>
      <p className="orders-help">
        Signez ou tamponnez une feuille blanche sans lignes, puis prenez-la en photo de face, sans ombre. Le fond blanc est enleve
        automatiquement.
      </p>
      <div className="marks-grid">
        {(["signature", "cachet"] as const).map((kind) => {
          const draft = drafts[kind];
          const image = draft ?? marks[kind];
          const label = DOCUMENT_MARK_LABELS[kind];
          return (
            <div className="marks-card" key={kind}>
              <strong>{label}</strong>
              <div className="marks-preview">{image ? <img src={image} alt={label} /> : <span>Aucune image</span>}</div>
              <small className="orders-muted">{draft ? "Verifiez le resultat, puis enregistrez." : HELP[kind]}</small>
              <div className="orders-row-actions">
                {draft ? (
                  <>
                    <button className="primary-btn" type="button" disabled={busy} onClick={() => void save(kind, draft)}>
                      Enregistrer
                    </button>
                    <button className="ghost-btn muted" type="button" disabled={busy} onClick={() => clearDraft(kind)}>
                      Annuler
                    </button>
                  </>
                ) : (
                  <>
                    <label className="ghost-btn marks-file">
                      {image ? "Remplacer" : "Choisir une photo"}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={busy}
                        aria-label={`Photo : ${label}`}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          choosePhoto(kind, file);
                        }}
                      />
                    </label>
                    {image ? (
                      <button className="danger-btn" type="button" disabled={busy} onClick={() => confirmDelete(kind)}>
                        Supprimer
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
