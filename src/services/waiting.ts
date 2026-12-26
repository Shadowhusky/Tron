import { useSyncExternalStore } from "react";
import type { Waiting } from "../../shared/goesOn.cjs";
import { IPC } from "../constants/ipc";
import { onConnectionChange } from "./ws-bridge";

const NONE: Waiting = {};
let now = NONE;
const watchers = new Set<() => void>();
let started = false;

function hear(next: unknown) {
  now = next && typeof next === "object" ? (next as Waiting) : NONE;
  watchers.forEach((watch) => watch());
}

function start() {
  started = true;
  const ipc = window.electron?.ipcRenderer;
  const ask = () => ipc?.invoke(IPC.TERMINAL_WAITING).then(hear, () => {});
  ipc?.on?.(IPC.TERMINAL_WAITING_CHANGED, hear);
  // It may have changed while the connection was gone.
  onConnectionChange((connected) => connected && void ask());
  void ask();
}

function watch(then: () => void) {
  if (!started) start();
  watchers.add(then);
  return () => void watchers.delete(then);
}

/** The sessions where an agent waits for the end of a limit and goes on by itself, and until when. */
export const useWaiting = () => useSyncExternalStore(watch, () => now);
