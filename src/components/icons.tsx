/** Line icons of the interface (24 x 24 grid). Decorative: the text beside them, or an aria-label, says what they do. */
const PATHS = {
  search: "M11 4a7 7 0 1 1 0 14a7 7 0 0 1 0-14M16 16l4.5 4.5",
  sync: "M20 11a8 8 0 0 0-14.5-3.5L4 9M4 4.5V9h4.5M4 13a8 8 0 0 0 14.5 3.5L20 15M20 19.5V15h-4.5",
  save: "M12 4v11M7.5 11L12 15.5L16.5 11M4.5 19.5h15",
  logout: "M10 4.5H5.5v15H10M14.5 8l4 4l-4 4M18.5 12H10",
  sales: "M4 5h2l2.2 10.5h9.6L20 8H7M9.5 19.5h.01M16.5 19.5h.01",
  expenses: "M6 3.5h12v17l-3-2l-3 2l-3-2l-3 2zM9 8.5h6M9 12.5h6",
  balance: "M4 19.5h16M6.5 16v-4M12 16V5.5M17.5 16V9",
  debts: "M12 4a8 8 0 1 1 0 16a8 8 0 0 1 0-16M12 8v4.5l3 1.8",
  stock: "M12 3.5l8 4.2v8.6l-8 4.2l-8-4.2V7.7zM4 7.7l8 4.3l8-4.3M12 12v8.5",
  document: "M6.5 3.5h7l4 4v13h-11zM13.5 3.5v4h4M9.5 12h5M9.5 16h5",
  check: "M12 4a8 8 0 1 1 0 16a8 8 0 0 1 0-16M8.5 12.2l2.4 2.4l4.6-5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
