import { useEffect, useRef, useSyncExternalStore } from "react";
import type changes from "../../../shared/changes.cjs";
import { useHandler } from "../../hooks/useHandler";
import { getBlocks, subscribeBlocks, type Block } from "../../services/blocks";
import { ask, ChangesError } from "./ask";

const lastEnded = (blocks: Block[]) => {
  for (let i = blocks.length - 1; i >= 0; i--) if (!blocks[i].open) return blocks[i].id;
  return undefined;
};

/** While an agent works, looking takes no more than one part in so many of the time. */
const PART = 20;

/**
 * Calls `look` when the files of a session may have changed: a command or a request ended, an agent in the terminal is
 * done or prints something, or the window or the connection is back. Nothing polls. `place` is anything that changes
 * where it looks.
 */
export function useLookAgain(sessionId: string, on: boolean, look: () => Promise<unknown>, place?: unknown) {
  const restsUntil = useRef(0);
  const run = useHandler(async () => {
    const from = Date.now();
    await look();
    restsUntil.current = Date.now() + PART * (Date.now() - from);
  });
  useEffect(() => {
    if (!on) return;
    run();
    const stop = new AbortController();
    const isOurs = (e: Event) => (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId;
    for (const event of ["tron:changes", "tron:externalAgent", "tron:terminalReattached"]) window.addEventListener(event, (e) => void (isOurs(e) && run()), { signal: stop.signal });
    let later: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener("tron:agentPrints", (e) => {
      if (!isOurs(e)) return;
      clearTimeout(later);
      later = setTimeout(run, Math.max(0, restsUntil.current - Date.now()));
    }, { signal: stop.signal });
    window.addEventListener("focus", () => run(), { signal: stop.signal });
    let ended = lastEnded(getBlocks(sessionId));
    const unsubscribe = subscribeBlocks((id, blocks) => {
      const now = id === sessionId ? lastEnded(blocks) : ended;
      if (now === ended) return;
      ended = now;
      run();
    });
    return () => {
      stop.abort();
      clearTimeout(later);
      unsubscribe();
    };
  }, [sessionId, on, run, place]);
}

const summaries = new Map<string, changes.Summary | null>();
const asking = new Set<string>();
const again = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** One question at a time for each session; what comes meanwhile is asked once more at the end. */
export async function lookAtFolder(sessionId: string) {
  if (asking.has(sessionId)) return void again.add(sessionId);
  asking.add(sessionId);
  try {
    summaries.set(sessionId, await ask(sessionId, "summary"));
  } catch (error) {
    // Without a connection the numbers stay as they were.
    if (error instanceof ChangesError) summaries.delete(sessionId);
  }
  asking.delete(sessionId);
  listeners.forEach((listener) => listener());
  if (again.delete(sessionId)) void lookAtFolder(sessionId);
}

/** The branch and the numbers of the folder a session is in. Null outside of a repository, and undefined while nobody knows. */
export const useSummary = (sessionId: string) => useSyncExternalStore(subscribe, () => summaries.get(sessionId));
