import { useEffect, useRef, useState } from "react";
import { IDLE_LIMIT_MS, IDLE_WARNING_MS, readLastActivity, saveLastActivity } from "../lib/idle";

type Props = {
  /** True on the PC, where the window closes; on the web the user is logged out. */
  closesApp: boolean;
  /** Synchronisation, printing or a "save as" window in progress: never cut in the middle. */
  isBusy: () => boolean;
  onExpire: () => void;
};

export function IdleGuard({ closesApp, isBusy, onExpire }: Props) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const callbacks = useRef({ isBusy, onExpire });
  callbacks.current = { isBusy, onExpire };

  useEffect(() => {
    let last = Date.now();
    let savedAt = last;
    let expired = false;
    let pointer = "";
    saveLastActivity(last);

    function check() {
      if (expired) return;
      const now = Date.now();
      last = Math.min(now, Math.max(last, readLastActivity() ?? 0));
      if (callbacks.current.isBusy()) {
        // The warning always comes before closing, so wait at its threshold.
        last = Math.max(last, now - (IDLE_LIMIT_MS - IDLE_WARNING_MS));
        setSecondsLeft(null);
        return;
      }
      const left = IDLE_LIMIT_MS - (now - last);
      if (left <= 0) {
        expired = true;
        callbacks.current.onExpire();
        return;
      }
      setSecondsLeft(left <= IDLE_WARNING_MS ? Math.ceil(left / 1000) : null);
    }

    function handleActivity(event: Event) {
      if (event instanceof PointerEvent && event.type === "pointermove") {
        // The browser also sends a move when the page changes under a still mouse.
        const position = `${event.screenX},${event.screenY}`;
        const moved = pointer !== "" && pointer !== position;
        pointer = position;
        if (!moved) return;
      }
      // After a sleep of the computer, the first touch must not cancel the closing.
      check();
      if (expired) return;
      last = Date.now();
      setSecondsLeft(null);
      if (last - savedAt >= 1000) {
        savedAt = last;
        saveLastActivity(last);
      }
    }

    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "touchmove"];
    events.forEach((name) => window.addEventListener(name, handleActivity, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 1000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, handleActivity, { capture: true }));
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, []);

  if (secondsLeft === null) return null;

  return (
    <div className="idle-warning" role="alertdialog" aria-modal="true" aria-label="Fermeture automatique">
      <div>
        <h2>Vous êtes toujours là ?</h2>
        <p>
          {closesApp ? "L'application va se fermer" : "Vous allez être déconnecté"} dans <b>{secondsLeft} s</b>.
        </p>
        <p>Ce qui n'est pas encore enregistré sera perdu.</p>
        <button className="primary-btn" type="button" autoFocus>
          Je suis là
        </button>
      </div>
    </div>
  );
}
