import { useState } from "react";
import { CANCEL_REASONS } from "../lib/sale-cancel";

type Props = {
  /** Money already received for this sale, as shown to the user. */
  received: string | null;
  onCancelSale: (reason: string) => Promise<void>;
};

export function SaleCancelPanel({ received, onCancelSale }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onCancelSale(reason);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "L'annulation a échoué.");
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="sale-cancel">
        <button className="ghost-btn danger" type="button" onClick={() => setOpen(true)}>
          Annuler cette vente
        </button>
      </div>
    );
  }

  return (
    <div className="sale-cancel open">
      <strong>Annuler cette vente ?</strong>
      <ul>
        <li>Les articles reviennent dans le stock.</li>
        <li>La vente ne compte plus dans les totaux.</li>
        {received ? <li>Argent à rendre au client : <b>{received}</b>.</li> : null}
        <li>On ne peut pas revenir en arrière.</li>
      </ul>
      <div className="sale-cancel-reasons">
        {CANCEL_REASONS.map((entry) => (
          <button key={entry} className={`ghost-btn muted${reason === entry ? " active" : ""}`} type="button" onClick={() => setReason(entry)}>
            {entry}
          </button>
        ))}
      </div>
      <label>
        Motif
        <input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} placeholder="Pourquoi annuler ?" />
      </label>
      {error ? <p className="error-text">{error}</p> : null}
      <div className="modal-actions">
        <button className="ghost-btn muted" type="button" onClick={() => setOpen(false)} disabled={busy}>
          Garder la vente
        </button>
        <button className="ghost-btn danger" type="button" onClick={() => void confirm()} disabled={busy || reason.trim().length < 3}>
          {busy ? "Annulation..." : "Oui, annuler la vente"}
        </button>
      </div>
    </div>
  );
}
