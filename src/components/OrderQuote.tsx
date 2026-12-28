import { FormEvent, useMemo, useState } from "react";
import { DOCUMENT_CURRENCY_LABELS, formatMoney, readSavedRate, saveRate } from "../lib/currency";
import { prepareOrderFile } from "../lib/order-files";
import {
  buildPriceHistory,
  formatOrderDate,
  formatOrderQuantity,
  formatPrice,
  formatUsdPrice,
  francsToGivenUsd,
  givenPrice,
  orderedUnits,
  orderedUnitSize,
  priceSizeLabel,
} from "../lib/purchase-orders";
import { repository } from "../lib/repository";
import type { DocumentCurrency, Product, PurchaseOrder, PurchaseOrderFile, PurchaseOrderItem } from "../types";
import { EmptyState, Modal } from "./ui";

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatFileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

/** Price being typed: the amount, and whether it is for one piece, a known lot, or a lot of another size. */
type PriceLine = { price: string; size: string; otherLot: boolean };

/** Prices received for an order: one price per article, the day, a remark and the documents. */
export function OrderQuoteModal({
  order,
  orders,
  products,
  onOrdersChange,
  onClose,
  onSaved,
}: {
  order: PurchaseOrder;
  orders: PurchaseOrder[];
  products: Product[];
  onOrdersChange: (orders: PurchaseOrder[]) => void;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [lines, setLines] = useState<Record<number, PriceLine>>(() =>
    Object.fromEntries(
      order.items.map((item) => {
        const given = givenPrice(item);
        const size = given?.size ?? orderedUnitSize(item);
        return [item.id, { price: given ? String(order.quoteUsdRate ? francsToGivenUsd(given.price, order.quoteUsdRate) : given.price) : "", size: String(size), otherLot: !knownSizes(item).some((entry) => entry.size === size) }];
      })
    )
  );
  const [quotedAt, setQuotedAt] = useState(order.quotedAt ?? localToday());
  const [note, setNote] = useState(order.quoteNote);
  const [currency, setCurrency] = useState<DocumentCurrency>(order.quoteUsdRate ? "USD" : "CDF");
  const [rate, setRate] = useState(() => String(order.quoteUsdRate ?? readSavedRate() ?? ""));
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Last price known for each article, on another order: helps to spot an increase or a typing mistake.
  const lastPrices = useMemo(() => {
    const history = buildPriceHistory(orders.filter((entry) => entry.id !== order.id));
    const latest = new Map<string, (typeof history)[number]>();
    history.forEach((entry) => {
      if (!latest.has(entry.articleKey)) latest.set(entry.articleKey, entry);
    });
    return latest;
  }, [orders, order.id]);

  /** The piece, then the lot ordered and the lot set on the product. */
  function knownSizes(item: PurchaseOrderItem) {
    const sizes = [{ size: 1, label: priceSizeLabel(item, 1) }];
    if (orderedUnitSize(item) > 1) sizes.push({ size: orderedUnitSize(item), label: priceSizeLabel(item, orderedUnitSize(item)) });
    const product = products.find((entry) => entry.id === item.productId);
    const packSize = Number(product?.packSize);
    if (product?.packLabel && packSize > 1 && !sizes.some((entry) => entry.size === packSize)) {
      sizes.push({ size: packSize, label: `${product.packLabel} de ${packSize}` });
    }
    return sizes;
  }

  function updateLine(itemId: number, changes: Partial<PriceLine>) {
    setLines((current) => ({ ...current, [itemId]: { ...current[itemId], ...changes } }));
  }

  function lineAmount(item: PurchaseOrderItem) {
    const price = Number(lines[item.id].price);
    const size = Number(lines[item.id].size);
    return price > 0 && size >= 1 ? Math.round((price / size) * orderedUnits(item) * 100) / 100 : 0;
  }

  const total = order.items.reduce((sum, item) => sum + lineAmount(item), 0);
  const inDollars = currency === "USD";
  const usdRate = inDollars && Number(rate) > 0 ? Number(rate) : null;
  const showAmount = (value: number) => (inDollars ? formatMoney(value, "USD") : formatPrice(value));
  const moneyChanged = inDollars ? Number(rate) !== order.quoteUsdRate : order.quoteUsdRate !== null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const hasPrices = order.items.some((item) => lines[item.id].price.trim() !== "");
    const hadPrices = order.items.some((item) => item.quotedPrice !== null);
    if (!hasPrices && !hadPrices && files.length === 0) {
      setError("Saisissez au moins un prix ou joignez un document.");
      return;
    }
    setBusy(true);
    try {
      if (hasPrices || hadPrices || note.trim() !== order.quoteNote || (moneyChanged && order.quoteUsdRate !== null)) {
        onOrdersChange(
          await repository.savePurchaseOrderQuote({
            orderId: order.id,
            quotedAt,
            note,
            usdRate: inDollars ? Number(rate) : null,
            prices: order.items.map((item) => ({
              itemId: item.id,
              price: lines[item.id].price.trim() === "" ? null : Number(lines[item.id].price),
              lotSize: Number(lines[item.id].size),
            })),
          })
        );
        if (inDollars && hasPrices) saveRate(Number(rate));
      }
      for (const file of files) {
        onOrdersChange(await repository.addPurchaseOrderFile({ orderId: order.id, ...(await prepareOrderFile(file)) }));
        // Already saved: not sent twice if the next one fails.
        setFiles((current) => current.filter((entry) => entry !== file));
      }
      onSaved(hasPrices ? `Prix du bon ${order.reference} enregistres.` : hadPrices ? `Prix du bon ${order.reference} retires.` : `Document ajoute au bon ${order.reference}.`);
    } catch (submitError) {
      setError(messageOf(submitError, "Impossible d'enregistrer les prix."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Prix recus - ${order.reference}`} onClose={() => !busy && onClose()} size="large">
      <form className="sales-form-modern" onSubmit={(event) => void handleSubmit(event)}>
        <p className="orders-help">
          Recopiez les prix donnes par {order.supplier}. Choisissez pour chaque article si le prix est donne a la piece ou au lot. Laissez vide un
          article sans prix. Le stock et vos prix d'achat ne changent pas
          maintenant : ils changent a la reception.
        </p>
        <div className="sales-form-row">
          <label>
            Prix recus le
            <input type="date" value={quotedAt} max={localToday()} onChange={(event) => setQuotedAt(event.target.value)} required />
          </label>
          <label>
            Remarque (facultatif)
            <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ex. : prix valables 15 jours" maxLength={500} />
          </label>
        </div>
        <div className="sales-form-row">
          <label>
            Prix donnes en
            <select value={currency} onChange={(event) => setCurrency(event.target.value as DocumentCurrency)}>
              {(Object.keys(DOCUMENT_CURRENCY_LABELS) as DocumentCurrency[]).map((value) => (
                <option key={value} value={value}>
                  {DOCUMENT_CURRENCY_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          {inDollars ? (
            <label>
              Taux : combien de francs pour 1 $
              <input type="number" min={100} step="any" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="Ex. : 2850" required />
            </label>
          ) : (
            <span />
          )}
        </div>
        {moneyChanged && inDollars !== (order.quoteUsdRate !== null) && order.quotedAt ? (
          <p className="orders-help">La monnaie a change : les chiffres deja ecrits ne sont pas convertis. Verifiez chaque prix.</p>
        ) : null}
        <div className="table-wrap">
          <table className="orders-table">
            <thead>
              <tr>
                <th>Article</th>
                <th>Commande</th>
                <th>Prix recu ({inDollars ? "$" : "FC"})</th>
                <th>Prix donne par</th>
                <th>Montant</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => {
                const last = lastPrices.get(item.productId ? `p${item.productId}` : `n${item.itemName.toLowerCase()}`);
                const line = lines[item.id];
                const size = Number(line.size) >= 1 ? Number(line.size) : 1;
                const sizes = knownSizes(item);
                const amount = lineAmount(item);
                return (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.itemName}</strong>
                      {last ? (
                        <small className="orders-muted">
                          Dernier prix : {last.unitPriceUsd !== null ? formatUsdPrice(last.unitPriceUsd * size) : formatPrice(last.unitPrice * size)} par {sizes.find((entry) => entry.size === size)?.label ?? `lot de ${size}`} chez {last.supplier}, le {formatOrderDate(last.date)}
                        </small>
                      ) : null}
                    </td>
                    <td>{formatOrderQuantity(item, item.quantity)}</td>
                    <td>
                      <div className="orders-qty-cell orders-price-cell">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={line.price}
                          onChange={(event) => updateLine(item.id, { price: event.target.value })}
                          aria-label={`Prix de ${item.itemName}`}
                        />
                      </div>
                    </td>
                    <td>
                      <div className="orders-qty-cell">
                        <select
                          value={line.otherLot ? "other" : line.size}
                          onChange={(event) =>
                            updateLine(item.id, event.target.value === "other" ? { otherLot: true, size: "" } : { otherLot: false, size: event.target.value })
                          }
                          aria-label={`Prix de ${item.itemName} donne par`}
                        >
                          {sizes.map((entry) => (
                            <option key={entry.size} value={entry.size}>
                              {entry.label}
                            </option>
                          ))}
                          <option value="other">{sizes.length > 1 ? "Autre lot..." : "Lot de..."}</option>
                        </select>
                        {line.otherLot ? (
                          <input
                            type="number"
                            min={2}
                            step={1}
                            value={line.size}
                            onChange={(event) => updateLine(item.id, { size: event.target.value })}
                            placeholder="Combien ?"
                            required={line.price.trim() !== ""}
                            aria-label={`Nombre d'unites dans le lot de ${item.itemName}`}
                          />
                        ) : null}
                      </div>
                      {amount > 0 && size > 1 ? (
                        <small className="orders-muted">
                          = {inDollars ? formatUsdPrice(Number(line.price) / size) : formatPrice(Number(line.price) / size)} par {item.unit || "piece"}
                        </small>
                      ) : null}
                    </td>
                    <td>{amount > 0 ? showAmount(amount) : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={4}>Total</th>
                <th>
                  {showAmount(total)}
                  {usdRate && total > 0 ? <small className="orders-muted">= {formatPrice(Math.round(total * usdRate * 100) / 100)}</small> : null}
                </th>
              </tr>
            </tfoot>
          </table>
        </div>
        <label>
          Photo ou PDF de la reponse (facultatif : vous pouvez enregistrer sans, et l'ajouter plus tard)
          <input
            type="file"
            accept="image/*,application/pdf"
            multiple
            disabled={busy}
            onChange={(event) => {
              const chosen = Array.from(event.target.files ?? []);
              event.target.value = "";
              setFiles((current) => [...current, ...chosen]);
            }}
          />
        </label>
        {files.length > 0 ? (
          <ul className="orders-files">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`}>
                <span>
                  <strong>{file.name}</strong>
                  <small className="orders-muted">{formatFileSize(file.size)} - sera ajoute a l'enregistrement</small>
                </span>
                <button className="ghost-btn muted" type="button" disabled={busy} onClick={() => setFiles((current) => current.filter((entry) => entry !== file))}>
                  Retirer
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? <p className="error-text">{error}</p> : null}
        <div className="sales-modern-actions">
          <button className="ghost-btn muted" type="button" disabled={busy} onClick={onClose}>
            Annuler
          </button>
          <button className="primary-btn" type="submit" disabled={busy}>
            {busy ? "Enregistrement..." : "Enregistrer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Documents of an order, in its detail window. */
export function OrderFiles({
  order,
  onDelete,
  onError,
}: {
  order: PurchaseOrder;
  onDelete: (file: PurchaseOrderFile) => void;
  onError: (message: string) => void;
}) {
  const [openingId, setOpeningId] = useState<number | null>(null);

  async function open(file: PurchaseOrderFile) {
    setOpeningId(file.id);
    try {
      await repository.openPurchaseOrderFile(file);
    } catch (error) {
      onError(messageOf(error, "Impossible d'ouvrir ce document."));
    } finally {
      setOpeningId(null);
    }
  }

  if (order.files.length === 0) return null;
  return (
    <>
      <h3 className="orders-subtitle">Documents recus</h3>
      <ul className="orders-files">
        {order.files.map((file) => (
          <li key={file.id}>
            <span>
              <strong>{file.fileName}</strong>
              <small className="orders-muted">
                {formatFileSize(file.sizeBytes)} - ajoute le {formatOrderDate(file.addedAt)}
                {file.userName ? ` par ${file.userName}` : ""}
                {file.pendingUpload ? " - pas encore envoye aux autres postes" : ""}
              </small>
            </span>
            <div className="orders-row-actions">
              <button className="ghost-btn" type="button" disabled={openingId !== null} onClick={() => void open(file)}>
                {openingId === file.id ? "Ouverture..." : "Ouvrir"}
              </button>
              {order.status !== "annulee" ? (
                <button className="danger-btn" type="button" onClick={() => onDelete(file)} aria-label={`Supprimer ${file.fileName}`}>
                  Supprimer
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const HISTORY_PAGE = 50;

/** What each article cost, at which supplier and when. */
export function PriceHistoryPanel({ orders, onOpenOrder }: { orders: PurchaseOrder[]; onOpenOrder: (orderId: number) => void }) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const history = useMemo(() => buildPriceHistory(orders), [orders]);
  const query = search.trim().toLowerCase();
  const shown = history.filter(
    (entry) => !query || [entry.itemName, entry.supplier, entry.reference].some((value) => value.toLowerCase().includes(query))
  );

  return (
    <section className="panel-card">
      <div className="panel-header">
        <h2>Historique des prix</h2>
      </div>
      {history.length === 0 ? (
        <EmptyState title="Aucun prix enregistre" description="Ouvrez un bon de commande puis cliquez sur Ajouter les prix recus." />
      ) : (
        <>
          <div className="section-tools">
            <input
              className="table-search-input"
              placeholder="Rechercher un article, un fournisseur ou un bon"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setLimit(HISTORY_PAGE);
              }}
            />
            <span className="section-count">{shown.length} prix</span>
          </div>
          {shown.length === 0 ? (
            <EmptyState title="Aucun prix trouve" description="Essayez une autre recherche." />
          ) : (
            <div className="table-wrap">
              <table className="orders-table">
                <thead>
                  <tr>
                    <th>Article</th>
                    <th>Date</th>
                    <th>Fournisseur</th>
                    <th>Prix recu</th>
                    <th>Prix par unite</th>
                    <th>Evolution</th>
                    <th>Bon</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((entry) => (
                    <tr key={entry.key}>
                      <td>
                        <strong>{entry.itemName}</strong>
                      </td>
                      <td>{formatOrderDate(entry.date)}</td>
                      <td>{entry.supplier}</td>
                      <td>
                        {entry.priceUsd !== null ? formatUsdPrice(entry.priceUsd) : formatPrice(entry.price)}
                        <small className="orders-muted">par {entry.priceUnit}</small>
                      </td>
                      <td>
                        {entry.unitPriceUsd !== null ? formatUsdPrice(entry.unitPriceUsd) : formatPrice(entry.unitPrice)}
                        <small className="orders-muted">par {entry.unit}</small>
                      </td>
                      <td>
                        {entry.change === null ? (
                          "-"
                        ) : (
                          <span className={`orders-change ${entry.change > 0 ? "up" : entry.change < 0 ? "down" : ""}`}>
                            {entry.change > 0 ? "+" : ""}
                            {entry.change.toLocaleString("fr-FR")} %
                          </span>
                        )}
                      </td>
                      <td>
                        <button className="ghost-btn" type="button" onClick={() => onOpenOrder(entry.orderId)}>
                          {entry.reference}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {shown.length > limit ? (
            <div className="orders-actions">
              <button className="ghost-btn" type="button" onClick={() => setLimit((current) => current + HISTORY_PAGE)}>
                Afficher plus
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
