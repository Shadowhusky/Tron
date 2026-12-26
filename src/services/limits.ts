import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ReachedLimit, Waiting } from "../../shared/goesOn.cjs";
import { IPC } from "../constants/ipc";
import { agentToRead } from "./agentActivity";

/** An agent in a terminal that has stopped because a limit of its plan was reached. */
export interface Stopped extends ReachedLimit {
  sessionId: string;
  /** Claude Code or Codex. */
  agent: string;
}

/** The last words stand in the file of an agent a moment after they are on the screen. One that has just started has none yet. */
const LOOKS_MS = [300, 1_500, 5_000, 12_000];
/** Somebody may have gone on there meanwhile. */
const EVERY_MS = 20_000;
/** An agent draws its screen again and again. */
const NOT_BEFORE_MS = 8_000;

const stopped = new Map<string, Stopped>();
let list: Stopped[] = [];
const watchers = new Set<() => void>();
const looks = new Map<string, { at: number; timers: ReturnType<typeof setTimeout>[] }>();

function keep(sessionId: string, now: Stopped | null) {
  if (JSON.stringify(stopped.get(sessionId) ?? null) === JSON.stringify(now)) return;
  if (now) stopped.set(sessionId, now);
  else stopped.delete(sessionId);
  list = [...stopped.values()];
  watchers.forEach((watch) => watch());
}

async function look(sessionId: string) {
  const agent = agentToRead(sessionId);
  if (!agent) return keep(sessionId, null);
  const limit = await window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_LIMIT, { sessionId }).catch(() => undefined) as ReachedLimit | null | undefined;
  // Without an answer nothing has changed.
  if (limit !== undefined) keep(sessionId, limit && { ...limit, sessionId, agent });
}

/** It has stopped just now, or was opened. */
function lookSoon(sessionId: string) {
  looks.get(sessionId)?.timers.forEach(clearTimeout);
  looks.set(sessionId, { at: Date.now(), timers: LOOKS_MS.map((ms) => setTimeout(look, ms, sessionId)) });
}

/** Follows the agents in these sessions. `works` are those that are busy now. */
export function useLimitWatch(sessions: string[], works: string[]) {
  const before = useRef({ sessions: [] as string[], works: [] as string[] });
  useEffect(() => {
    const was = before.current;
    before.current = { sessions, works };
    for (const id of sessions) if (!was.sessions.includes(id) || (was.works.includes(id) && !works.includes(id))) lookSoon(id);
    for (const id of [...stopped.keys()]) if (works.includes(id) || !sessions.includes(id)) keep(id, null);
  }, [sessions, works]);

  useEffect(() => {
    const ipc = window.electron?.ipcRenderer;
    // A turn that ends at once is over before anybody has seen that it began.
    const stopData = ipc?.on?.(IPC.TERMINAL_INCOMING_DATA, ({ id, data }: { id: string; data?: string }) => {
      if (/\blimit\b/i.test(data ?? "") && Date.now() - (looks.get(id)?.at ?? 0) > NOT_BEFORE_MS) lookSoon(id);
    });
    const stopWaiting = ipc?.on?.(IPC.TERMINAL_WAITING_CHANGED, (now: Waiting) => {
      for (const id of new Set([...stopped.keys(), ...Object.keys(now ?? {})])) void look(id);
    });
    const timer = setInterval(() => [...stopped.keys()].forEach(look), EVERY_MS);
    return () => {
      stopData?.();
      stopWaiting?.();
      clearInterval(timer);
    };
  }, []);
}

const watch = (then: () => void) => {
  watchers.add(then);
  return () => void watchers.delete(then);
};
export const useStopped = () => useSyncExternalStore(watch, () => list);

/** They go on by themselves when the limit is over, or not any more. */
export async function goOnThen(sessions: string[], isOn: boolean) {
  await Promise.all(sessions.map((sessionId) => window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_GO_ON, { sessionId, on: isOn }).catch(() => {})));
  await Promise.all(sessions.map(look));
}
