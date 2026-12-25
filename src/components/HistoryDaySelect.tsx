import { HISTORY_DAY_LABELS, type HistoryDay } from "../lib/history-access";

export function HistoryDaySelect({ value, onChange }: { value: HistoryDay; onChange: (day: HistoryDay) => void }) {
  return (
    <label className="history-day">
      <span>Journée</span>
      <select value={value} onChange={(event) => onChange(event.target.value as HistoryDay)}>
        {(Object.keys(HISTORY_DAY_LABELS) as HistoryDay[]).map((day) => (
          <option key={day} value={day}>
            {HISTORY_DAY_LABELS[day]}
          </option>
        ))}
      </select>
    </label>
  );
}
