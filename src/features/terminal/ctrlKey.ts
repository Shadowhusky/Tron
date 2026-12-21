import { useSyncExternalStore } from "react";

/** The session whose next key gets the ctrl key of the touch keyboard. */
let held: string | null = null;
const listeners = new Set<() => void>();

export function holdCtrl(sessionId: string | null) {
  held = sessionId;
  listeners.forEach((changed) => changed());
}

/** Turns a letter into its control character when ctrl is held, and lets go. */
export function applyCtrl(sessionId: string, data: string): string {
  if (held !== sessionId || !/^[a-z@[\\\]^_ ]$/i.test(data)) return data;
  holdCtrl(null);
  return data === " " ? "\0" : String.fromCharCode(data.toUpperCase().charCodeAt(0) & 0x1f);
}

export const useCtrlHeld = (sessionId: string) =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => held === sessionId,
  );
