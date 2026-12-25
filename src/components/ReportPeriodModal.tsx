import { useState, type FormEvent } from "react";
import type { DayRange } from "../lib/dashboard";
import { formatDay } from "../lib/history-access";
import { Modal } from "./ui";

type Props = {
  today: string;
  /** Oldest day that this account may see; null means no limit. */
  oldestDay: string | null;
  initial: DayRange;
  shortcuts: Array<{ label: string; range: DayRange }>;
  busy: boolean;
  onGenerate: (range: DayRange) => void;
  onClose: () => void;
};

export function ReportPeriodModal({ today, oldestDay, initial, shortcuts, busy, onGenerate, onClose }: Props) {
  const [range, setRange] = useState(initial);
  const [error, setError] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!range.start || !range.end) return setError("Choisissez les deux dates.");
    if (range.start > range.end) return setError("La date « Du » doit être avant la date « Au ».");
    if (range.end > today) return setError("La date « Au » ne peut pas être après aujourd'hui.");
    if (oldestDay && range.start < oldestDay) {
      return setError(`Votre compte peut voir seulement à partir du ${formatDay(oldestDay)}.`);
    }
    setError("");
    onGenerate(range);
  }

  return (
    <Modal title="Générer un rapport" onClose={onClose}>
      <form className="report-period" onSubmit={handleSubmit} noValidate>
        <div className="report-period-shortcuts">
          {shortcuts.map((shortcut) => (
            <button
              key={shortcut.label}
              className={`ghost-btn ${shortcut.range.start === range.start && shortcut.range.end === range.end ? "active" : ""}`}
              type="button"
              onClick={() => {
                setRange(shortcut.range);
                setError("");
              }}
            >
              {shortcut.label}
            </button>
          ))}
        </div>
        <div className="report-period-dates">
          <label>
            Du
            <input
              type="date"
              value={range.start}
              min={oldestDay ?? undefined}
              max={today}
              onChange={(event) => setRange({ ...range, start: event.target.value })}
            />
          </label>
          <label>
            Au
            <input
              type="date"
              value={range.end}
              min={oldestDay ?? undefined}
              max={today}
              onChange={(event) => setRange({ ...range, end: event.target.value })}
            />
          </label>
        </div>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="modal-actions">
          <button className="ghost-btn muted" type="button" onClick={onClose}>
            Annuler
          </button>
          <button className="primary-btn" type="submit" disabled={busy}>
            {busy ? "Préparation..." : "Voir le rapport"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
