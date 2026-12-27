import { useEffect } from "react";
import { IPC } from "../constants/ipc";
import { agentThere } from "./agentActivity";

const EVERY_MS = 5_000;

/** Tells every few seconds where an agent has printed something, for whoever shows what it does to files. While all of them are quiet nothing happens. */
export function useAgentPrints() {
  useEffect(() => {
    const printed = new Set<string>();
    const stop = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_INCOMING_DATA, ({ id }: { id: string }) => printed.add(id));
    const timer = setInterval(() => {
      for (const sessionId of printed) if (agentThere(sessionId)) window.dispatchEvent(new CustomEvent("tron:agentPrints", { detail: { sessionId } }));
      printed.clear();
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
      stop?.();
    };
  }, []);
}
