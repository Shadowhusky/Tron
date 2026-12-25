import { IPC } from "../constants/ipc";
import type { AppMachine } from "../types";
import { isElectronApp } from "../utils/platform";
import { onConnectionChange } from "./ws-bridge";

/** A terminal that is open in the app on the computer this page comes from. */
export interface AppSession {
  id: string;
  name: string;
  /** An agent works in it, or waits for an answer. */
  working?: boolean;
  needsYou?: boolean;
  /** The other computer that it is on, where the app is connected over SSH. */
  machine?: AppMachine;
  /** That one cannot be reached now, and why the app does not try again by itself. */
  away?: string;
}

const NONE: AppSession[] = [];
/** Null until the app has put back its tabs. */
let list: AppSession[] | null = null;
const watchers = new Set<() => void>();
let started = false;

function hear(next: unknown) {
  if (next === null) return;
  list = Array.isArray(next) ? next.filter((one): one is AppSession => typeof one?.id === "string" && typeof one?.name === "string") : [];
  watchers.forEach((watch) => watch());
}

function start() {
  started = true;
  const ipc = window.electron?.ipcRenderer;
  ipc?.on?.(IPC.APP_SESSIONS_CHANGED, hear);
  // The list may have changed while the connection was gone.
  onConnectionChange((connected) => connected && ipc?.invoke(IPC.APP_SESSIONS).then(hear, () => list ?? hear([])));
}

/** Pages of the app have its terminals already, so only pages in a browser hear of them. */
export function watchAppSessions(watch: () => void) {
  if (!started && !isElectronApp()) start();
  watchers.add(watch);
  return () => void watchers.delete(watch);
}

export const appSessions = () => list ?? NONE;
export const isListed = () => list !== null;

/** From then on this page is one more screen of it. */
export const showFromApp = (sessionId: string): Promise<unknown> => window.electron!.ipcRenderer.invoke(IPC.APP_OPEN, { sessionId });
