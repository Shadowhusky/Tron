import { IPC } from "../constants/ipc";
import { isElectronApp } from "../utils/platform";
import { onConnectionChange } from "./ws-bridge";

/** A terminal that is open in the app on the computer this page comes from. */
export interface AppSession {
  id: string;
  name: string;
  /** An agent works in it, or waits for an answer. */
  working?: boolean;
  needsYou?: boolean;
}

let list: AppSession[] = [];
const watchers = new Set<() => void>();
let started = false;

function hear(next: unknown) {
  list = Array.isArray(next) ? next.filter((one): one is AppSession => typeof one?.id === "string" && typeof one?.name === "string") : [];
  watchers.forEach((watch) => watch());
}

function start() {
  started = true;
  const ipc = window.electron?.ipcRenderer;
  ipc?.on?.(IPC.APP_SESSIONS_CHANGED, hear);
  // The list may have changed while the connection was gone.
  onConnectionChange((connected) => connected && ipc?.invoke(IPC.APP_SESSIONS).then(hear, () => hear([])));
}

/** Pages of the app have its terminals already, so only pages in a browser hear of them. */
export function watchAppSessions(watch: () => void) {
  if (!started && !isElectronApp()) start();
  watchers.add(watch);
  return () => void watchers.delete(watch);
}

export const appSessions = () => list;
