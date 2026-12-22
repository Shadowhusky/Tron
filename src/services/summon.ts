import { useSyncExternalStore } from "react";
import { IPC } from "../constants/ipc";
import { isElectronApp } from "../utils/platform";

const NAMES: Record<string, string> = {
  meta: "Super",
  ctrl: "Control",
  alt: "Alt",
  shift: "Shift",
  enter: "Return",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
};

/** A combo the way Electron writes it: "alt+space" → "Alt+Space". */
export const acceleratorOf = (combo: string) =>
  combo
    .split("+")
    .map((key) => NAMES[key] ?? (key.length > 1 && !/^f\d+$/.test(key) ? key[0].toUpperCase() + key.slice(1) : key.toUpperCase()))
    .join("+");

let taken = false;
const listeners = new Set<() => void>();

/** The keys that call Tron from any other program, or none. */
export async function setSummon(combo: string) {
  if (!isElectronApp()) return;
  const works = await window.electron!.ipcRenderer.invoke(IPC.APP_SUMMON, combo && acceleratorOf(combo)).catch(() => false);
  if (taken === !works) return;
  taken = !works;
  listeners.forEach((listener) => listener());
}

/** Whether another program has the keys. */
export const useSummonTaken = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => taken,
  );
