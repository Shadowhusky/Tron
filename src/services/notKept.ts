import { useSyncExternalStore } from "react";
import { IPC } from "../constants/ipc";
import { sayError } from "../utils/sayError";
import { onConnectionChange } from "./ws-bridge";

let why: string | null = null;
const watchers = new Set<() => void>();
let started = false;

function hear(next: unknown) {
  if (next === why) return;
  why = typeof next === "string" ? next : null;
  watchers.forEach((watch) => watch());
}
function start() {
  started = true;
  const ipc = window.electron?.ipcRenderer;
  const ask = () => ipc?.invoke(IPC.STORAGE_TROUBLE).then(hear, () => {});
  ipc?.on?.(IPC.STORAGE_TROUBLE, hear);
  onConnectionChange((connected) => connected && void ask());
  void ask();
}
function watch(then: () => void) {
  if (!started) start();
  watchers.add(then);
  return () => void watchers.delete(then);
}
const FULL = /^(ENOSPC|EDQUOT)$/;

/** What keeps the computer from keeping anything new, in words, or nothing while all is well. */
export function useNotKept() {
  const code = useSyncExternalStore(watch, () => why);
  return code && `${sayError(`${code}: `)} Nothing new is kept${FULL.test(code) ? " until there is room" : ""}.`;
}
