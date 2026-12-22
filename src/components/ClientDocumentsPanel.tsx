import { FormEvent, useState } from "react";
import { COMPANY_INFO_KEYS, COMPANY_INFO_LABELS, DEFAULT_COMPANY_INFO } from "../lib/company";
import { repository } from "../lib/repository";
import type { Client, ClientDocumentProfile, CompanyInfoKey } from "../types";

type Mode = "default" | "hidden" | "custom";
type FieldState = { mode: Mode; value: string };
type EditorState = { id?: number; clientName: string; fields: Record<CompanyInfoKey, FieldState> };

type ConfirmRequest = {
  title: string;
  message: string;
  actionLabel: string;
  tone?: "danger" | "default";
  onConfirm: () => Promise<void> | void;
};

function toFields(profile?: ClientDocumentProfile): Record<CompanyInfoKey, FieldState> {
  return Object.fromEntries(
    COMPANY_INFO_KEYS.map((field) => {
      const value = profile ? profile[field] : null;
      const state: FieldState = value === null ? { mode: "default", value: "" } : value === "" ? { mode: "hidden", value: "" } : { mode: "custom", value };
      return [field, state];
    })
  ) as Record<CompanyInfoKey, FieldState>;
}

function summary(profile: ClientDocumentProfile) {
  return COMPANY_INFO_KEYS.filter((field) => profile[field] !== null)
    .map((field) => `${COMPANY_INFO_LABELS[field]} : ${profile[field] === "" ? "masque" : profile[field]}`)
    .join(" - ");
}

/** Super admin only: clients who do not get the usual RCCM, Id. Nat, N° Impot or phone on their documents. */
export function ClientDocumentsPanel({
  profiles,
  clients,
  onProfilesChange,
  showToast,
  askConfirmation,
}: {
  profiles: ClientDocumentProfile[];
  clients: Client[];
  onProfilesChange: (profiles: ClientDocumentProfile[]) => void;
  showToast: (tone: "success" | "error" | "info", message: string) => void;
  askConfirmation: (request: ConfirmRequest) => void;
}) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function setField(field: CompanyInfoKey, changes: Partial<FieldState>) {
    setEditor((current) => (current ? { ...current, fields: { ...current.fields, [field]: { ...current.fields[field], ...changes } } } : current));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    setError("");
    const missing = COMPANY_INFO_KEYS.find((field) => editor.fields[field].mode === "custom" && !editor.fields[field].value.trim());
    if (missing) {
      setError(`${COMPANY_INFO_LABELS[missing]} : ecrivez la valeur a imprimer, ou choisissez "Masquer".`);
      return;
    }
    setBusy(true);
    try {
      const values = Object.fromEntries(
        COMPANY_INFO_KEYS.map((field) => {
          const state = editor.fields[field];
          return [field, state.mode === "default" ? null : state.mode === "hidden" ? "" : state.value];
        })
      ) as Record<CompanyInfoKey, string | null>;
      onProfilesChange(await repository.saveClientDocumentProfile({ id: editor.id, clientName: editor.clientName, ...values }));
      showToast("success", `Informations de ${editor.clientName.trim()} enregistrees.`);
      setEditor(null);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Impossible d'enregistrer.");
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(profile: ClientDocumentProfile) {
    askConfirmation({
      title: "Revenir aux informations habituelles",
      message: `${profile.clientName} recevra de nouveau les informations habituelles sur ses prochains documents.`,
      actionLabel: "Confirmer",
      onConfirm: async () => {
        try {
          onProfilesChange(await repository.deleteClientDocumentProfile(profile.id));
          showToast("success", `${profile.clientName} recoit de nouveau les informations habituelles.`);
        } catch (deleteError) {
          showToast("error", deleteError instanceof Error ? deleteError.message : "Impossible de changer ce client.");
        }
      },
    });
  }

  return (
    <section className="panel-card">
      <div className="panel-header supply-header">
        <h2>Informations par client</h2>
        <div className="action-strip">
          {!editor ? (
            <button className="primary-btn" type="button" onClick={() => setEditor({ clientName: "", fields: toFields() })}>
              Ajouter un client
            </button>
          ) : null}
        </div>
      </div>
      <p className="orders-help">
        Par defaut, les factures, tickets et proformas portent le N° RCCM, l'Id. Nat, le N° Impot et le telephone habituels. Ici, vous pouvez
        les masquer ou les remplacer pour certains clients. Le client est reconnu par son nom, tel qu'il est ecrit sur la vente ou la proforma.
      </p>

      {editor ? (
        <form className="sales-form-modern client-docs-form" onSubmit={(event) => void handleSubmit(event)}>
          <label>
            Client
            <input
              list="client-docs-names"
              value={editor.clientName}
              onChange={(event) => setEditor((current) => (current ? { ...current, clientName: event.target.value } : current))}
              placeholder="Nom exact du client"
              maxLength={120}
              required
              autoFocus
            />
            <datalist id="client-docs-names">
              {clients.map((client) => (
                <option key={client.id} value={client.name} />
              ))}
            </datalist>
          </label>
          <div className="table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th>Information</th>
                  <th>Habituellement</th>
                  <th>Pour ce client</th>
                </tr>
              </thead>
              <tbody>
                {COMPANY_INFO_KEYS.map((field) => {
                  const state = editor.fields[field];
                  return (
                    <tr key={field}>
                      <td>
                        <strong>{COMPANY_INFO_LABELS[field]}</strong>
                      </td>
                      <td>{DEFAULT_COMPANY_INFO[field]}</td>
                      <td>
                        <div className="orders-qty-cell client-docs-cell">
                          <select
                            value={state.mode}
                            onChange={(event) => setField(field, { mode: event.target.value as Mode })}
                            aria-label={`${COMPANY_INFO_LABELS[field]} pour ce client`}
                          >
                            <option value="default">Habituel</option>
                            <option value="hidden">Masquer</option>
                            <option value="custom">Remplacer par...</option>
                          </select>
                          {state.mode === "custom" ? (
                            <input
                              value={state.value}
                              onChange={(event) => setField(field, { value: event.target.value })}
                              placeholder="Valeur a imprimer"
                              maxLength={60}
                              aria-label={`Nouvelle valeur : ${COMPANY_INFO_LABELS[field]}`}
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {error ? <p className="error-text">{error}</p> : null}
          <div className="sales-modern-actions">
            <button className="ghost-btn muted" type="button" disabled={busy} onClick={() => setEditor(null)}>
              Annuler
            </button>
            <button className="primary-btn" type="submit" disabled={busy}>
              Enregistrer
            </button>
          </div>
        </form>
      ) : null}

      {profiles.length === 0 ? (
        !editor ? <p className="orders-muted">Aucun client particulier : tout le monde recoit les informations habituelles.</p> : null
      ) : (
        <ul className="orders-files">
          {profiles.map((profile) => (
            <li key={profile.id}>
              <span>
                <strong>{profile.clientName}</strong>
                <small className="orders-muted">{summary(profile)}</small>
              </span>
              <div className="orders-row-actions">
                <button
                  className="ghost-btn"
                  type="button"
                  onClick={() => {
                    setError("");
                    setEditor({ id: profile.id, clientName: profile.clientName, fields: toFields(profile) });
                  }}
                >
                  Modifier
                </button>
                <button className="danger-btn" type="button" onClick={() => confirmDelete(profile)}>
                  Revenir a l'habituel
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
