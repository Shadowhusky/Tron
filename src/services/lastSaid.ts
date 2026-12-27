import { useEffect, useSyncExternalStore } from "react";
import type { LastWords } from "../../shared/transcript.cjs";
import { IPC } from "../constants/ipc";

/** So often it is asked while somebody sees it. */
const EVERY_MS = 3_000;

const known = new Map<string, LastWords | null>();
const watchers = new Set<() => void>();
const watch = (then: () => void) => {
  watchers.add(then);
  return () => void watchers.delete(then);
};

/** What was said last in a session with an agent, in one line or also `isWhole`. Null where nobody can read that, undefined without an answer. */
export const askLastSaid = async (sessionId: string, isWhole = false): Promise<LastWords | null | undefined> =>
  window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_LAST_SAID, { sessionId, isWhole }).catch(() => undefined);

async function look(sessionId: string) {
  const now = await askLastSaid(sessionId);
  const before = known.get(sessionId);
  // An agent that has read many pictures since then has still said that last.
  if (now === undefined || (!now && before) || JSON.stringify(before) === JSON.stringify(now)) return;
  known.set(sessionId, now);
  watchers.forEach((then) => then());
}

/** The same for as long as it is shown. Undefined until it is known. */
export function useLastSaid(sessionId: string, isAgent: boolean) {
  useEffect(() => {
    if (!isAgent) return;
    void look(sessionId);
    const timer = setInterval(look, EVERY_MS, sessionId);
    return () => clearInterval(timer);
  }, [sessionId, isAgent]);
  const said = useSyncExternalStore(watch, () => known.get(sessionId));
  return isAgent ? said : null;
}
