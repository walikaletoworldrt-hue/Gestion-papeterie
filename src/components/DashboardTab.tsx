import { useMemo, useState } from "react";
import {
  addDaysTo,
  buildSalesBars,
  computeTotals,
  DASHBOARD_PRESET_LABELS,
  expiringProformas,
  firstActivityDay,
  latestSales,
  niceMaximum,
  percentChange,
  previousRange,
  resolveRange,
  topArticles,
  type DashboardPreset,
  type SalesBar,
} from "../lib/dashboard";
import { formatOrderDate, formatPrice } from "../lib/purchase-orders";
import { toLocalDay } from "../lib/sale-client";
import type { CybercafeSale, ExpenseItem, Proforma, SaleRecord, StockRow, TabId } from "../types";
import { historyLabel, historyRange } from "../lib/history-access";
import { HistoryDaySelect, type HistoryChoice } from "./HistoryDaySelect";
import { Icon, type IconName } from "./icons";
import { EmptyState } from "./ui";

type Props = {
  userName: string;
  /** Administrators: expenses, balance and trends. The others see today's sales and what to do. */
  showFinances: boolean;
  /** Accounts that see one day at a time (the lists hold only that day); null for the super administrator. */
  historyChoice: HistoryChoice | null;
  loading: boolean;
  sales: SaleRecord[];
  cybercafeSales: CybercafeSale[];
  expenses: ExpenseItem[];
  proformas: Proforma[];
  currentStock: StockRow[];
  /** Products low or out of stock that no open order covers yet. */
  productsToOrderCount: number;
  openDebts: SaleRecord[];
  overdueDebts: SaleRecord[];
  onOpenTab: (tab: TabId) => void;
  onOpenSale: (saleId: number) => void;
};

type Task = { key: string; icon: IconName; tone: "danger" | "warning"; text: string; action: string; tab: TabId };

const sumDue = (debts: SaleRecord[]) => debts.reduce((sum, sale) => sum + sale.balanceDue, 0);
const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

const COMPARED_WITH: Record<DashboardPreset, string> = {
  today: "hier",
  "7d": "les 7 jours d'avant",
  "30d": "les 30 jours d'avant",
  month: "les mêmes jours du mois passé",
  year: "les mêmes jours de l'an passé",
  all: "",
  custom: "la période d'avant",
};

export function DashboardTab({
  userName,
  showFinances,
  historyChoice,
  loading,
  sales,
  cybercafeSales,
  expenses,
  proformas,
  currentStock,
  productsToOrderCount,
  openDebts,
  overdueDebts,
  onOpenTab,
  onOpenSale,
}: Props) {
  const today = toLocalDay();
  const [preset, setPreset] = useState<DashboardPreset>("month");
  const [customStart, setCustomStart] = useState(() => `${today.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today);

  const historyPick = historyChoice?.pick ?? null;

  const figures = useMemo(() => {
    const data = { sales, cybercafeSales, expenses };
    const range =
      historyPick !== null
      ? historyRange(today, historyPick)
      : resolveRange(preset, today, { firstDay: firstActivityDay(data), customStart, customEnd });
    const before = historyPick !== null ? null : previousRange(preset, range);
    const totals = computeTotals(data, range);
    return {
      range,
      totals,
      change: before ? percentChange(totals.salesAmount, computeTotals(data, before).salesAmount) : null,
      chart: buildSalesBars(data, range),
      articles: topArticles(sales, range),
      latest: latestSales(sales),
    };
  }, [sales, cybercafeSales, expenses, preset, customStart, customEnd, today, historyPick]);

  const { totals, range } = figures;
  const lowStock = currentStock.filter((item) => item.currentStock <= item.alertThreshold);
  const outOfStock = lowStock.filter((item) => item.currentStock <= 0).length;
  const expiring = expiringProformas(proformas, today);

  const tasks: Task[] = [];
  const stockCount = showFinances ? productsToOrderCount : lowStock.length;
  if (stockCount > 0) {
    tasks.push({
      key: "stock",
      icon: "stock",
      tone: outOfStock > 0 ? "danger" : "warning",
      text: showFinances
        ? `${plural(stockCount, "produit à commander", "produits à commander")}${outOfStock > 0 ? `, ${plural(outOfStock, "produit en rupture", "produits en rupture")} de stock` : ""}`
        : `${plural(stockCount, "produit bientôt fini", "produits bientôt finis")}${outOfStock > 0 ? `, dont ${outOfStock} en rupture` : ""}`,
      action: showFinances ? "Commander" : "Voir le stock",
      tab: showFinances ? "orders" : "current-stock",
    });
  }
  if (overdueDebts.length > 0) {
    tasks.push({
      key: "debts",
      icon: "debts",
      tone: "danger",
      text: `${plural(overdueDebts.length, "dette en retard", "dettes en retard")} : ${formatPrice(sumDue(overdueDebts))}`,
      action: "Voir les dettes",
      tab: "debts",
    });
  }
  if (expiring.length > 0) {
    const first = expiring.reduce((soonest, entry) => ((entry.validUntil ?? "") < (soonest.validUntil ?? "") ? entry : soonest));
    const when = first.validUntil === today ? "aujourd'hui" : first.validUntil === addDaysTo(today, 1) ? "demain" : `le ${formatOrderDate(first.validUntil)}`;
    tasks.push({
      key: "proformas",
      icon: "document",
      tone: "warning",
      text:
        expiring.length === 1
          ? `Proforma de ${first.clientName} : prix valables jusqu'${when === "aujourd'hui" ? "à aujourd'hui" : when === "demain" ? "à demain" : `au ${formatOrderDate(first.validUntil)}`}`
          : `${expiring.length} proformas expirent bientôt (la première ${when})`,
      action: "Voir les proformas",
      tab: "proformas",
    });
  }

  const dateText = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className={`dash ${showFinances ? "" : "simple"}`}>
      <header className="dash-head">
        <div>
          <h1>Bonjour{userName ? ` ${userName}` : ""}</h1>
          <p>{dateText}</p>
        </div>
        {historyChoice ? (
          <div className="dash-period">
            <HistoryDaySelect {...historyChoice} />
          </div>
        ) : (
          <div className="dash-period">
            <label>
              Période
              <select value={preset} onChange={(event) => setPreset(event.target.value as DashboardPreset)}>
                {(Object.keys(DASHBOARD_PRESET_LABELS) as DashboardPreset[]).map((key) => (
                  <option key={key} value={key}>
                    {DASHBOARD_PRESET_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            {preset === "custom" ? (
              <>
                <label>
                  Du
                  <input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} />
                </label>
                <label>
                  Au
                  <input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} />
                </label>
              </>
            ) : null}
          </div>
        )}
      </header>

      <section className="dash-kpis" aria-label="Chiffres clés" aria-busy={loading}>
        <article className="dash-kpi">
          <span>
            <i className="dash-icon">
              <Icon name="sales" />
            </i>
            {!historyChoice
              ? "Ventes"
              : historyPick === 0
                ? "Ventes du jour"
                : historyPick === 1
                  ? "Ventes d'hier"
                  : historyPick === "week"
                    ? "Ventes des 7 derniers jours"
                    : `Ventes du ${historyLabel(historyChoice.today, historyChoice.pick)}`}
          </span>
          <strong>{loading ? "..." : formatPrice(totals.salesAmount)}</strong>
          <small>
            {plural(totals.salesCount, "vente", "ventes")}
            {totals.cybercafeAmount > 0 ? `, dont cybercafé ${formatPrice(totals.cybercafeAmount)}` : ""}
          </small>
          {showFinances && figures.change !== null ? (
            <small className={`dash-change ${figures.change < 0 ? "down" : figures.change > 0 ? "up" : ""}`}>
              <b>
                {figures.change > 0 ? "▲ +" : figures.change < 0 ? "▼ " : ""}
                {figures.change} %
              </b>{" "}
              par rapport à {COMPARED_WITH[preset]}
            </small>
          ) : null}
        </article>
        {showFinances ? (
          <>
            <article className="dash-kpi">
              <span>
                <i className="dash-icon">
                  <Icon name="expenses" />
                </i>
                Dépenses
              </span>
              <strong>{loading ? "..." : formatPrice(totals.expensesAmount)}</strong>
              <small>{plural(totals.expensesCount, "dépense", "dépenses")}</small>
            </article>
            <article className="dash-kpi">
              <span>
                <i className="dash-icon">
                  <Icon name="balance" />
                </i>
                Ventes moins dépenses
              </span>
              <strong className={totals.balance < 0 ? "negative" : ""}>{loading ? "..." : formatPrice(totals.balance)}</strong>
              <small>Hors prix d'achat des produits</small>
            </article>
            <article className="dash-kpi">
              <span>
                <i className={`dash-icon ${overdueDebts.length > 0 ? "danger" : ""}`}>
                  <Icon name="debts" />
                </i>
                Les clients vous doivent
              </span>
              <strong>{loading ? "..." : formatPrice(sumDue(openDebts))}</strong>
              <small>
                {openDebts.length === 0 ? "Aucune dette à ce jour" : `${plural(openDebts.length, "dette", "dettes")} à ce jour`}
                {overdueDebts.length > 0 ? `, ${overdueDebts.length} en retard` : ""}
              </small>
            </article>
          </>
        ) : null}
      </section>

      <section className="dash-card">
        <h2>À faire</h2>
        {loading ? (
          <p className="dash-calm">Chargement...</p>
        ) : tasks.length === 0 ? (
          <p className="dash-calm good">
            <Icon name="check" />
            Rien d'urgent pour le moment.
          </p>
        ) : (
          <ul className="dash-tasks">
            {tasks.map((task) => (
              <li key={task.key}>
                <i className={`dash-icon ${task.tone}`}>
                  <Icon name={task.icon} />
                </i>
                <span>{task.text}</span>
                <button className="ghost-btn" type="button" onClick={() => onOpenTab(task.tab)}>
                  {task.action}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {showFinances ? (
        <>
          {range.start === range.end && historyChoice ? null : (
          <section className="dash-card">
            <div className="dash-card-head">
              <h2>Ventes par {figures.chart.grouping}</h2>
              <span>
                {formatOrderDate(range.start)}
                {range.start !== range.end ? ` - ${formatOrderDate(range.end)}` : ""}
              </span>
            </div>
            {totals.salesCount === 0 ? (
              <EmptyState title="Aucune vente sur cette période" description="Choisissez une autre période en haut de la page." />
            ) : (
              <SalesChart bars={figures.chart.bars} grouping={figures.chart.grouping} />
            )}
          </section>
          )}

          <div className="dash-columns">
            <section className="dash-card">
              <h2>Articles les plus vendus</h2>
              {figures.articles.length === 0 ? (
                <p className="dash-calm">Aucun article vendu sur cette période.</p>
              ) : (
                <ol className="dash-ranking">
                  {figures.articles.map((article) => (
                    <li key={article.name}>
                      <span>{article.name}</span>
                      <strong>{formatPrice(article.amount)}</strong>
                      <i style={{ width: `${(article.amount / figures.articles[0].amount) * 100}%` }} aria-hidden="true" />
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className="dash-card">
              <div className="dash-card-head">
                <h2>Dernières ventes</h2>
                <button className="dash-link" type="button" onClick={() => onOpenTab("sales")}>
                  {historyChoice ? "Voir les ventes" : "Toutes les ventes"}
                </button>
              </div>
              {sales.length === 0 ? (
                <p className="dash-calm">Aucune vente enregistrée.</p>
              ) : (
                <ul className="dash-sales">
                  {figures.latest.map((sale) => (
                    <li key={sale.id}>
                      <button type="button" onClick={() => onOpenSale(sale.id)}>
                        <span>
                          <b>{sale.clientName}</b>
                          <small>
                            {sale.date} - {sale.reference}
                          </small>
                        </span>
                        <strong>{formatPrice(sale.amount)}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SalesChart({ bars, grouping }: { bars: SalesBar[]; grouping: string }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const maximum = niceMaximum(Math.max(...bars.map((bar) => bar.amount)));
  // About 8 dates under the axis, whatever the number of bars.
  const labelStep = Math.max(1, Math.ceil(bars.length / 8));
  const active = bars.find((bar) => bar.key === activeKey) ?? null;

  return (
    <>
      <p className="dash-readout">
        {active
          ? `${active.title} : ${formatPrice(active.amount)} - ${plural(active.count, "vente", "ventes")}`
          : "Touchez ou survolez une barre pour voir le détail."}
      </p>
      <div className="dash-chart" role="img" aria-label={`Ventes par ${grouping}. Les chiffres sont dans le tableau sous le graphique.`}>
        <div className="dash-axis" aria-hidden="true">
          {[1, 0.5, 0].map((part) => (
            <span key={part} style={{ bottom: `${part * 100}%` }}>
              {(maximum * part).toLocaleString("fr-FR")}
            </span>
          ))}
        </div>
        <div className="dash-plot" onMouseLeave={() => setActiveKey(null)}>
          {bars.map((bar, index) => (
            <div key={bar.key} className={`dash-slot ${bar.key === activeKey ? "active" : ""}`} onMouseEnter={() => setActiveKey(bar.key)}>
              <i style={{ height: `${(bar.amount / maximum) * 100}%` }} />
              {index % labelStep === 0 ? <span className={(index / labelStep) % 2 === 1 ? "minor" : ""}>{bar.label}</span> : null}
            </div>
          ))}
        </div>
      </div>
      <details className="dash-details">
        <summary>Voir les chiffres</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Période</th>
                <th>Montant</th>
                <th>Ventes</th>
              </tr>
            </thead>
            <tbody>
              {bars.map((bar) => (
                <tr key={bar.key}>
                  <td>{bar.title}</td>
                  <td>{formatPrice(bar.amount)}</td>
                  <td>{bar.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
