import { useEffect, useSyncExternalStore } from "react";
import type changes from "../../../shared/changes.cjs";
import { useHandler } from "../../hooks/useHandler";
import { getBlocks, subscribeBlocks, type Block } from "../../services/blocks";
import { ask, ChangesError } from "./ask";

const lastEnded = (blocks: Block[]) => {
  for (let i = blocks.length - 1; i >= 0; i--) if (!blocks[i].open) return blocks[i].id;
  return undefined;
};

/**
 * Calls `look` when the files of a session may have changed: a command or a request ended, an agent in the
 * terminal is done, or the window is back. Nothing polls. `place` is anything that changes where it looks.
 */
export function useLookAgain(sessionId: string, on: boolean, look: () => void, place?: unknown) {
  const run = useHandler(look);
  useEffect(() => {
    if (!on) return;
    run();
    const stop = new AbortController();
    const ours = (e: Event) => (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId && run();
    for (const event of ["tron:changes", "tron:externalAgent"]) window.addEventListener(event, ours, { signal: stop.signal });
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
    if (error instanceof ChangesError) summaries.set(sessionId, null);
  }
  asking.delete(sessionId);
  listeners.forEach((listener) => listener());
  if (again.delete(sessionId)) void lookAtFolder(sessionId);
}

/** The branch and the numbers of the folder a session is in. */
export const useSummary = (sessionId: string) => useSyncExternalStore(subscribe, () => summaries.get(sessionId) ?? null);
