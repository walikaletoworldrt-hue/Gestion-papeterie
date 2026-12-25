import { historyDayLabel } from "../lib/history-access";

export type HistoryChoice = {
  today: string;
  /** Day shown: 0 is today, 1 is yesterday... */
  daysAgo: number;
  /** Number of days that can be chosen, today included. */
  daysAllowed: number;
  onChange: (daysAgo: number) => void;
};

export function HistoryDaySelect({ today, daysAgo, daysAllowed, onChange }: HistoryChoice) {
  return (
    <label className="history-day">
      <span>Journée</span>
      <select value={daysAgo} onChange={(event) => onChange(Number(event.target.value))}>
        {Array.from({ length: daysAllowed }, (_, index) => (
          <option key={index} value={index}>
            {historyDayLabel(today, index)}
          </option>
        ))}
      </select>
    </label>
  );
}
