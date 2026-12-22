import { FormEvent, useMemo, useState } from "react";
import { describePack, hasPack } from "../lib/packaging";
import { companyInfoFor, describeCompanyInfoChanges } from "../lib/company";
import { buildProformaHtml, PROFORMA_UNITS, PROFORMA_VALIDITY_DAYS, proformaLineTotal, proformaTotal } from "../lib/proformas";
import { currencySymbol, DOCUMENT_CURRENCY_LABELS, fcToUsd, formatMoney, rateText, readSavedRate, saveRate } from "../lib/currency";
import { formatOrderDate } from "../lib/purchase-orders";
import { repository } from "../lib/repository";
import { toLocalDay } from "../lib/sale-client";
import type { Client, ClientDocumentProfile, DocumentCurrency, DocumentMarks, Product, Proforma, Service } from "../types";
import { EmptyState, Modal } from "./ui";

type ConfirmRequest = {
  title: string;
  message: string;
  actionLabel: string;
  tone?: "danger" | "default";
  onConfirm: () => Promise<void> | void;
};

type Props = {
  proformas: Proforma[];
  products: Product[];
  services: Service[];
  clients: Client[];
  /** Clients who get other numbers on their documents. */
  clientProfiles: ClientDocumentProfile[];
  /** Administrators: special prices, articles outside the catalogue, deletion. */
  canPriceAndDelete: boolean;
  logoSrc: string;
  documentMarks: DocumentMarks;
  signDocuments: boolean;
  onSignDocumentsChange: (signed: boolean) => void;
  onProformasChange: (proformas: Proforma[]) => void;
  showToast: (tone: "success" | "error" | "info", message: string) => void;
  askConfirmation: (request: ConfirmRequest) => void;
};

/** One line being typed. choice: "p12" = product 12, "s3" = service 3, "" = article outside the catalogue. */
type EditorLine = { key: number; code: string; choice: string; itemName: string; unit: string; byPack: boolean; quantity: string; price: string };

type EditorState = { id?: number; reference?: string; currency: DocumentCurrency; rate: string; clientName: string; clientPhone: string; validUntil: string; note: string; lines: EditorLine[] };

const AGE_FILTERS = [
  { months: 0, label: "Toutes les proformas" },
  { months: 1, label: "Plus de 1 mois" },
  { months: 3, label: "Plus de 3 mois" },
  { months: 6, label: "Plus de 6 mois" },
  { months: 12, label: "Plus de 1 an" },
];

let lineKey = 1;

function dayPlus(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toLocalDay(date);
}

export function ProformasTab({
  proformas,
  products,
  services,
  clients,
  clientProfiles,
  canPriceAndDelete,
  logoSrc,
  documentMarks,
  signDocuments,
  onSignDocumentsChange,
  onProformasChange,
  showToast,
  askConfirmation,
}: Props) {
  const [search, setSearch] = useState("");
  const [minimumAge, setMinimumAge] = useState(0);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [detailId, setDetailId] = useState<number | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const today = toLocalDay();
  const sortedProducts = useMemo(() => [...products].sort((left, right) => left.name.localeCompare(right.name, "fr")), [products]);
  const sortedServices = useMemo(
    () => services.filter((service) => service.active).sort((left, right) => left.name.localeCompare(right.name, "fr")),
    [services]
  );
  const detail = proformas.find((entry) => entry.id === detailId) ?? null;

  const ageLimit = new Date();
  ageLimit.setMonth(ageLimit.getMonth() - minimumAge);
  const query = search.trim().toLowerCase();
  const filtered = proformas.filter(
    (entry) =>
      (minimumAge === 0 || new Date(entry.createdAt) < ageLimit) &&
      (!query || [entry.reference, entry.clientName, entry.clientPhone, ...entry.items.map((item) => item.itemName)].some((value) => value.toLowerCase().includes(query)))
  );
  // Only what is on screen: a hidden proforma is never deleted by surprise.
  const chosen = filtered.filter((entry) => selected[entry.id]);

  const productOf = (line: EditorLine) => (line.choice.startsWith("p") ? products.find((entry) => entry.id === Number(line.choice.slice(1))) : undefined);
  const serviceOf = (line: EditorLine) => (line.choice.startsWith("s") ? services.find((entry) => entry.id === Number(line.choice.slice(1))) : undefined);

  /** Catalogue price, in dollars when the proforma is in dollars. */
  function cataloguePrice(line: EditorLine, currency: DocumentCurrency, rate: string) {
    const product = productOf(line);
    const francs = product ? (line.byPack ? Number(product.packPrice) : product.sellingPrice) : serviceOf(line)?.unitPrice ?? null;
    if (francs === null || currency === "CDF") return francs;
    return Number(rate) > 0 ? fcToUsd(francs, Number(rate)) : null;
  }

  /** Other currency or other rate: catalogue prices are converted again, prices typed by hand are converted. */
  function changeMoney(changes: { currency?: DocumentCurrency; rate?: string }) {
    setEditor((current) => {
      if (!current) return current;
      const currency = changes.currency ?? current.currency;
      const rate = changes.rate ?? current.rate;
      const lines = current.lines.map((line) => {
        if (productOf(line) || serviceOf(line)) {
          const price = cataloguePrice(line, currency, rate);
          return { ...line, price: price === null ? "" : String(price) };
        }
        const price = Number(line.price);
        if (!(price > 0) || currency === current.currency) return line;
        if (currency === "USD") return Number(rate) > 0 ? { ...line, price: String(fcToUsd(price, Number(rate))) } : line;
        return Number(current.rate) > 0 ? { ...line, price: String(Math.round(price * Number(current.rate) * 100) / 100) } : line;
      });
      return { ...current, currency, rate, lines };
    });
  }

  /** Unit printed by default: the pack ("Rame de 500"), the product's unit, or "service". */
  function defaultUnit(line: EditorLine) {
    const product = productOf(line);
    if (product) return line.byPack && hasPack(product) ? describePack(product.packLabel, product.packSize) : product.unit || "piece";
    if (serviceOf(line)) return "service";
    return line.unit || "piece";
  }

  function newLine(currency: DocumentCurrency, rate: string): EditorLine {
    const line: EditorLine = {
      key: lineKey++,
      code: "",
      choice: sortedProducts[0] ? `p${sortedProducts[0].id}` : sortedServices[0] ? `s${sortedServices[0].id}` : "",
      itemName: "",
      unit: "piece",
      byPack: false,
      quantity: "1",
      price: "",
    };
    return { ...line, unit: defaultUnit(line), price: String(cataloguePrice(line, currency, rate) ?? "") };
  }

  function openNew() {
    setEditorError("");
    const rate = String(readSavedRate() ?? "");
    setEditor({ currency: "CDF", rate, clientName: "", clientPhone: "", validUntil: dayPlus(PROFORMA_VALIDITY_DAYS), note: "", lines: [newLine("CDF", rate)] });
  }

  function openEdit(proforma: Proforma) {
    setEditorError("");
    setDetailId(null);
    setEditor({
      id: proforma.id,
      reference: proforma.reference,
      clientName: proforma.clientName,
      clientPhone: proforma.clientPhone,
      validUntil: proforma.validUntil ?? dayPlus(PROFORMA_VALIDITY_DAYS),
      note: proforma.note,
      currency: proforma.currency,
      rate: String(proforma.exchangeRate ?? readSavedRate() ?? ""),
      lines: proforma.items.map((item) => ({
        key: lineKey++,
        code: item.productCode,
        choice: item.productId ? `p${item.productId}` : item.serviceId ? `s${item.serviceId}` : "",
        itemName: item.itemName,
        unit: item.unit,
        byPack: Boolean(item.packLabel),
        quantity: String(item.quantity),
        price: String(item.unitPrice),
      })),
    });
  }

  function updateLine(key: number, changes: Partial<EditorLine>, catalogue = false) {
    setEditor((current) =>
      current
        ? {
            ...current,
            lines: current.lines.map((line) => {
              if (line.key !== key) return line;
              const next = { ...line, ...changes };
              // Another article or another way of selling it: back to the catalogue price.
              return catalogue ? { ...next, unit: defaultUnit(next), price: String(cataloguePrice(next, current.currency, current.rate) ?? "") } : next;
            }),
          }
        : current
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    setEditorError("");
    setBusy(true);
    try {
      const next = await repository.saveProforma({
        id: editor.id,
        clientName: editor.clientName,
        clientPhone: editor.clientPhone,
        validUntil: editor.validUntil,
        note: editor.note,
        currency: editor.currency,
        exchangeRate: editor.currency === "USD" ? Number(editor.rate) : null,
        items: editor.lines.map((line) => ({
          productId: productOf(line)?.id ?? null,
          serviceId: serviceOf(line)?.id ?? null,
          productCode: line.code,
          itemName: line.itemName,
          unit: line.unit,
          saleUnit: line.byPack ? "pack" : "unit",
          quantity: Number(line.quantity),
          unitPrice: Number(line.price),
        })),
      });
      onProformasChange(next);
      if (editor.currency === "USD") saveRate(Number(editor.rate));
      const saved = editor.id ? next.find((entry) => entry.id === editor.id) : next[0];
      setEditor(null);
      setDetailId(saved?.id ?? null);
      showToast("success", `Proforma ${saved?.reference ?? ""} enregistree. Le stock n'a pas change.`);
    } catch (error) {
      setEditorError(error instanceof Error ? error.message : "Impossible d'enregistrer la proforma.");
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(entries: Proforma[]) {
    const one = entries.length === 1 ? entries[0] : null;
    askConfirmation({
      title: one ? "Supprimer la proforma" : "Supprimer les proformas",
      message: `${
        one ? `La proforma ${one.reference} (${one.clientName}) sera supprimee` : `${entries.length} proformas seront supprimees`
      } definitivement, sur tous les postes. Le stock et les ventes ne changent pas.`,
      actionLabel: one ? "Supprimer" : `Supprimer ${entries.length} proformas`,
      tone: "danger",
      onConfirm: async () => {
        setBusy(true);
        try {
          onProformasChange(await repository.deleteProformas(entries.map((entry) => entry.id)));
          setSelected({});
          setDetailId(null);
          showToast("success", one ? `Proforma ${one.reference} supprimee.` : `${entries.length} proformas supprimees.`);
        } catch (error) {
          showToast("error", error instanceof Error ? error.message : "Impossible de supprimer.");
        } finally {
          setBusy(false);
        }
      },
    });
  }

  function documentHtml(proforma: Proforma, autoPrint: boolean) {
    return buildProformaHtml(proforma, {
      logoSrc,
      autoPrint,
      info: companyInfoFor(proforma.clientName, clientProfiles),
      marks: { ...documentMarks, signature: signDocuments ? documentMarks.signature : null },
    });
  }

  function print(proforma: Proforma) {
    const popup = window.open("", "_blank", "width=1000,height=900");
    if (!popup) {
      showToast("error", "Impossible d'ouvrir la fenetre d'impression. Autorisez les popups puis reessayez.");
      return;
    }
    popup.document.open();
    popup.document.write(documentHtml(proforma, true));
    popup.document.close();
  }

  async function exportPdf(proforma: Proforma) {
    if (!repository.isDesktop) {
      showToast("info", "Sur le site web, choisissez \"Enregistrer au format PDF\" dans la fenetre d'impression.");
      print(proforma);
      return;
    }
    setPdfBusy(true);
    try {
      const path = await repository.exportExpenseReportPdf(documentHtml(proforma, false), `proforma-${proforma.reference}`);
      showToast(path ? "success" : "error", path ? `PDF enregistre : ${path}` : "Impossible de creer le PDF.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Impossible de creer le PDF.");
    } finally {
      setPdfBusy(false);
    }
  }

  const isExpired = (proforma: Proforma) => Boolean(proforma.validUntil && proforma.validUntil < today);
  const editorTotal = editor
    ? proformaTotal({ items: editor.lines.map((line) => ({ quantity: Number(line.quantity) || 0, unitPrice: Number(line.price) || 0 })) })
    : 0;

  return (
    <>
      <section className="panel-card">
        <div className="panel-header supply-header">
          <h2>Factures proforma</h2>
          <div className="action-strip">
            <button className="primary-btn" type="button" onClick={openNew}>
              Nouvelle proforma
            </button>
          </div>
        </div>
        <p className="orders-help">
          Une proforma est une offre de prix pour un client. Elle ne diminue pas le stock et ne compte pas dans les ventes.
        </p>
        <div className="section-tools">
          <input
            className="table-search-input"
            placeholder="Rechercher par numero, client ou article"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="stock-filters sales-filters">
            <select value={minimumAge} onChange={(event) => setMinimumAge(Number(event.target.value))} aria-label="Anciennete">
              {AGE_FILTERS.map((entry) => (
                <option key={entry.months} value={entry.months}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <span className="section-count">{filtered.length} proforma(s)</span>
        </div>

        {proformas.length === 0 ? (
          <EmptyState title="Aucune proforma" description="Cliquez sur Nouvelle proforma quand un client vous en demande une." />
        ) : filtered.length === 0 ? (
          <EmptyState title="Aucune proforma trouvee" description="Essayez une autre recherche ou une autre anciennete." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="orders-table">
                <thead>
                  <tr>
                    {canPriceAndDelete ? (
                      <th>
                        <input
                          type="checkbox"
                          checked={chosen.length === filtered.length}
                          onChange={(event) => setSelected(event.target.checked ? Object.fromEntries(filtered.map((entry) => [entry.id, true])) : {})}
                          aria-label="Tout choisir"
                        />
                      </th>
                    ) : null}
                    <th>Numero</th>
                    <th>Date</th>
                    <th>Client</th>
                    <th>Articles</th>
                    <th>Total</th>
                    <th>Valable jusqu'au</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((entry) => (
                    <tr key={entry.id}>
                      {canPriceAndDelete ? (
                        <td>
                          <input
                            type="checkbox"
                            checked={Boolean(selected[entry.id])}
                            onChange={(event) => setSelected((current) => ({ ...current, [entry.id]: event.target.checked }))}
                            aria-label={`Choisir ${entry.reference}`}
                          />
                        </td>
                      ) : null}
                      <td className="sales-reference-cell">{entry.reference}</td>
                      <td>{formatOrderDate(entry.createdAt)}</td>
                      <td>
                        {entry.clientName}
                        {entry.clientPhone ? <small className="orders-muted">{entry.clientPhone}</small> : null}
                      </td>
                      <td>{entry.items.length}</td>
                      <td>{formatMoney(proformaTotal(entry), entry.currency)}</td>
                      <td>
                        {formatOrderDate(entry.validUntil)}
                        {isExpired(entry) ? <small className="orders-muted">Expiree</small> : null}
                      </td>
                      <td>
                        <div className="orders-row-actions">
                          <button className="ghost-btn" type="button" onClick={() => setDetailId(entry.id)}>
                            Ouvrir
                          </button>
                          <button className="ghost-btn" type="button" onClick={() => print(entry)}>
                            Imprimer
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canPriceAndDelete && chosen.length > 0 ? (
              <div className="orders-actions">
                <span className="section-count">{chosen.length} choisie(s)</span>
                <button className="danger-btn" type="button" disabled={busy} onClick={() => confirmDelete(chosen)}>
                  Supprimer la selection
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {detail ? (
        <Modal title={`Proforma ${detail.reference}`} onClose={() => setDetailId(null)} size="large">
          <div className="orders-detail-head">
            <div>
              <span>Client</span>
              <strong>{detail.clientName}</strong>
              {detail.clientPhone ? <small className="orders-muted">{detail.clientPhone}</small> : null}
            </div>
            <div>
              <span>Date</span>
              <strong>{formatOrderDate(detail.createdAt)}</strong>
            </div>
            <div>
              <span>Valable jusqu'au</span>
              <strong>
                {formatOrderDate(detail.validUntil)}
                {isExpired(detail) ? " (expiree)" : ""}
              </strong>
            </div>
            <div>
              <span>Faite par</span>
              <strong>{detail.userName || "-"}</strong>
            </div>
            <div>
              <span>Monnaie</span>
              <strong>{detail.currency === "USD" && detail.exchangeRate ? `Dollars (${rateText(detail.exchangeRate)})` : "Francs"}</strong>
            </div>
          </div>
          {detail.note ? <p className="orders-help">Remarque : {detail.note}</p> : null}
          {describeCompanyInfoChanges(detail.clientName, clientProfiles) ? (
            <p className="orders-help client-docs-note">Pour ce client : {describeCompanyInfoChanges(detail.clientName, clientProfiles)}.</p>
          ) : null}
          <div className="table-wrap">
            <table className="orders-table">
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Quantite</th>
                  <th>Prix unitaire</th>
                  <th>Montant</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.itemName}</strong>
                      {item.productCode ? <small className="orders-muted">{item.productCode}</small> : null}
                    </td>
                    <td>
                      {item.quantity} {item.unit}
                    </td>
                    <td>{formatMoney(item.unitPrice, detail.currency)}</td>
                    <td>{formatMoney(proformaLineTotal(item), detail.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={3}>Total</th>
                  <th>{formatMoney(proformaTotal(detail), detail.currency)}</th>
                </tr>
              </tfoot>
            </table>
          </div>
          {documentMarks.signature ? (
            <label className="marks-check">
              <input type="checkbox" checked={signDocuments} onChange={(event) => onSignDocumentsChange(event.target.checked)} />
              Mettre ma signature
            </label>
          ) : null}
          <div className="orders-detail-actions">
            <button className="primary-btn" type="button" onClick={() => print(detail)}>
              Imprimer
            </button>
            <button className="ghost-btn" type="button" disabled={pdfBusy} onClick={() => void exportPdf(detail)}>
              {pdfBusy ? "Creation du PDF..." : "Enregistrer en PDF"}
            </button>
            <button className="ghost-btn" type="button" onClick={() => openEdit(detail)}>
              Modifier
            </button>
            {canPriceAndDelete ? (
              <button className="danger-btn" type="button" disabled={busy} onClick={() => confirmDelete([detail])}>
                Supprimer
              </button>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {editor ? (
        <Modal title={editor.id ? `Modifier la proforma ${editor.reference ?? ""}` : "Nouvelle proforma"} onClose={() => !busy && setEditor(null)} size="large">
          <form className="sales-form-modern" onSubmit={(event) => void handleSubmit(event)}>
            <div className="sales-form-row">
              <label>
                Client
                <input
                  list="proforma-clients"
                  value={editor.clientName}
                  onChange={(event) => {
                    const clientName = event.target.value;
                    const known = clients.find((client) => client.name.trim().toLowerCase() === clientName.trim().toLowerCase());
                    setEditor((current) => (current ? { ...current, clientName, clientPhone: current.clientPhone || known?.phone || "" } : current));
                  }}
                  placeholder="Nom du client ou de l'entreprise"
                  maxLength={120}
                  required
                  autoFocus
                />
                <datalist id="proforma-clients">
                  {clients.map((client) => (
                    <option key={client.id} value={client.name} />
                  ))}
                </datalist>
              </label>
              <label>
                Telephone (facultatif)
                <input
                  value={editor.clientPhone}
                  onChange={(event) => setEditor((current) => (current ? { ...current, clientPhone: event.target.value } : current))}
                  maxLength={40}
                />
              </label>
            </div>
            <div className="sales-form-row">
              <label>
                Prix valables jusqu'au
                <input
                  type="date"
                  value={editor.validUntil}
                  onChange={(event) => setEditor((current) => (current ? { ...current, validUntil: event.target.value } : current))}
                  required
                />
              </label>
              <label>
                Remarque (facultatif, imprimee)
                <input
                  value={editor.note}
                  onChange={(event) => setEditor((current) => (current ? { ...current, note: event.target.value } : current))}
                  placeholder="Ex. : livraison comprise"
                  maxLength={300}
                />
              </label>
            </div>
            <div className="sales-form-row">
              <label>
                Monnaie de la proforma
                <select value={editor.currency} onChange={(event) => changeMoney({ currency: event.target.value as DocumentCurrency })}>
                  <option value="CDF">{DOCUMENT_CURRENCY_LABELS.CDF}</option>
                  <option value="USD">{DOCUMENT_CURRENCY_LABELS.USD}</option>
                </select>
              </label>
              {editor.currency === "USD" ? (
                <label>
                  Taux : combien de francs pour 1 $
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={editor.rate}
                    onChange={(event) => changeMoney({ rate: event.target.value })}
                    placeholder="Ex. : 2850"
                    required
                  />
                </label>
              ) : (
                <span />
              )}
            </div>

            <div className="table-wrap">
              <table className="orders-table orders-editor-table">
                <thead>
                  <tr>
                    <th>Code produit</th>
                    <th>Article</th>
                    <th>Unite</th>
                    <th>Quantite</th>
                    <th>Prix ({currencySymbol(editor.currency)})</th>
                    <th>Montant</th>
                    <th aria-label="Retirer" />
                  </tr>
                </thead>
                <tbody>
                  {editor.lines.map((line) => {
                    const product = productOf(line);
                    const service = serviceOf(line);
                    return (
                      <tr key={line.key}>
                        <td>
                          <input
                            className="proforma-code-input"
                            value={line.code}
                            onChange={(event) => updateLine(line.key, { code: event.target.value })}
                            placeholder="Ex. ADAPCOMS2"
                            maxLength={40}
                            aria-label="Code produit du client"
                          />
                        </td>
                        <td>
                          <select
                            value={product || service ? line.choice : ""}
                            onChange={(event) => updateLine(line.key, { choice: event.target.value, byPack: false }, true)}
                            aria-label="Article"
                          >
                            {canPriceAndDelete || !(product || service) ? <option value="">-- Article hors catalogue --</option> : null}
                            <optgroup label="Produits">
                              {sortedProducts.map((entry) => (
                                <option key={entry.id} value={`p${entry.id}`}>
                                  {entry.name}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Services">
                              {sortedServices.map((entry) => (
                                <option key={entry.id} value={`s${entry.id}`}>
                                  {entry.name}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {product ? (
                            <small className="orders-muted">
                              En stock : {product.quantity} {product.unit}
                            </small>
                          ) : !service ? (
                            <div className="orders-free-item">
                              <input
                                value={line.itemName}
                                onChange={(event) => updateLine(line.key, { itemName: event.target.value })}
                                placeholder="Nom de l'article"
                                maxLength={160}
                                readOnly={!canPriceAndDelete}
                              />
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {product && hasPack(product) ? (
                            <select
                              value={line.byPack ? "pack" : "unit"}
                              onChange={(event) => updateLine(line.key, { byPack: event.target.value === "pack" }, true)}
                              aria-label="Vendu par"
                            >
                              <option value="unit">{product.unit || "piece"}</option>
                              <option value="pack">{describePack(product.packLabel, product.packSize)}</option>
                            </select>
                          ) : null}
                          <input
                            className="proforma-unit-input"
                            list="proforma-units"
                            value={line.unit}
                            onChange={(event) => updateLine(line.key, { unit: event.target.value })}
                            placeholder="Piece, boite, rame..."
                            maxLength={30}
                            aria-label="Unite imprimee"
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={line.quantity}
                            onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                            required
                            aria-label="Quantite"
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={line.price}
                            readOnly={!canPriceAndDelete}
                            onChange={(event) => updateLine(line.key, { price: event.target.value })}
                            required
                            aria-label="Prix"
                          />
                        </td>
                        <td>{formatMoney(proformaLineTotal({ quantity: Number(line.quantity) || 0, unitPrice: Number(line.price) || 0 }), editor.currency)}</td>
                        <td>
                          <button
                            className="ghost-btn muted"
                            type="button"
                            onClick={() =>
                              setEditor((current) => (current ? { ...current, lines: current.lines.filter((entry) => entry.key !== line.key) } : current))
                            }
                          >
                            Retirer
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th colSpan={5}>Total</th>
                    <th colSpan={2}>{formatMoney(editorTotal, editor.currency)}</th>
                  </tr>
                </tfoot>
              </table>
            </div>
            <datalist id="proforma-units">
              {PROFORMA_UNITS.map((unit) => (
                <option key={unit} value={unit} />
              ))}
            </datalist>
            <button className="ghost-btn" type="button" onClick={() => setEditor((current) => (current ? { ...current, lines: [...current.lines, newLine(current.currency, current.rate)] } : current))}>
              + Ajouter un article
            </button>
            {!canPriceAndDelete ? <p className="orders-help">Les prix sont ceux du catalogue. Un administrateur peut accorder un prix special.</p> : null}
            <p className="orders-help">Code produit : facultatif, ecrivez le code donne par le client (par exemple celui de son offre). Il est imprime sur la proforma.</p>
            {editorError ? <p className="error-text">{editorError}</p> : null}
            <div className="sales-modern-actions">
              <button className="ghost-btn muted" type="button" disabled={busy} onClick={() => setEditor(null)}>
                Annuler
              </button>
              <button className="primary-btn" type="submit" disabled={busy || editor.lines.length === 0}>
                Enregistrer la proforma
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}
