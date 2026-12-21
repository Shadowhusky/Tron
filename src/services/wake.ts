import { IPC } from "../constants/ipc";
import { isElectronApp } from "../utils/platform";

/** Shorter than this out of sight, and connections are trusted. */
const AWAY_MS = 5_000;
/** How long a connection has to answer after a wake-up. */
export const WAKE_ANSWER_MS = 4_000;

const listeners = new Set<() => void>();
let last = 0;

/** Several signs come with one wake-up, and each connection is checked once. */
function woke() {
  if (Date.now() - last < 10_000) return;
  last = Date.now();
  listeners.forEach((check) => check());
}

function listen() {
  if (isElectronApp()) window.electron?.ipcRenderer?.on?.(IPC.POWER_WAKE, woke);
  window.addEventListener("online", woke);
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) woke();
  });
  // Timers stand still while the computer sleeps, and the clock goes on. Hidden pages are slowed down anyway.
  let tick = Date.now();
  setInterval(() => {
    if (Date.now() - tick > 20_000 && !document.hidden) woke();
    tick = Date.now();
  }, 5_000);
}

let listening = false;

/** Calls `check` when this device is back from sleep, from a long time out of sight, or on a network again. */
export function onWake(check: () => void) {
  if (!listening && typeof document !== "undefined") {
    listening = true;
    listen();
  }
  listeners.add(check);
  return () => void listeners.delete(check);
}
