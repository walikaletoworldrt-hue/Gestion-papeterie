import { historyLabel, historyPicks, type HistoryPick } from "../lib/history-access";

export type HistoryChoice = {
  today: string;
  pick: HistoryPick;
  /** Number of days that can be seen, today included. */
  daysAllowed: number;
  onChange: (pick: HistoryPick) => void;
};

export function HistoryDaySelect({ today, pick, daysAllowed, onChange }: HistoryChoice) {
  return (
    <label className="history-day">
      <span>Journée</span>
      <select value={pick} onChange={(event) => onChange(event.target.value === "week" ? "week" : Number(event.target.value))}>
        {historyPicks(daysAllowed).map((entry) => (
          <option key={entry} value={entry}>
            {historyLabel(today, entry)}
          </option>
        ))}
      </select>
    </label>
  );
}
