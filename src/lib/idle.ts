/** Automatic closing when nobody touches the application. */
export const IDLE_LIMIT_MS = 2 * 60_000;
export const IDLE_WARNING_MS = 20_000;

const storageKey = "walikale-last-activity";

/**
 * Web only: the browser keeps the session after the page is closed, so the last activity is kept too.
 * It is shared by the tabs: working in one tab keeps the others open.
 */
export function saveLastActivity(time = Date.now()) {
  if (window.desktopApi) return;
  try {
    window.localStorage.setItem(storageKey, String(time));
  } catch {
    // Storage blocked by the browser: the timer of this page still works.
  }
}

export function readLastActivity(): number | null {
  if (window.desktopApi) return null;
  try {
    const value = Number(window.localStorage.getItem(storageKey));
    return value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function isSessionStale(now = Date.now()) {
  const last = readLastActivity();
  return last !== null && now - last >= IDLE_LIMIT_MS;
}
