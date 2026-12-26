// Terminal snapshots (SerializeAddon output) share localStorage's ~5M-char
// origin quota with the layout, so they stay bounded per pane, are pruned once
// their session is gone, and are the first thing evicted under quota pressure.
import { memory, PICTURES } from "../services/memory";

/** Per-snapshot ceiling; scrollback is trimmed until the serialization fits. */
export const MAX_SNAPSHOT_CHARS = 256 * 1024;
const SCROLLBACK_STEPS = [1000, 300, 0];

export const termSnapshotKey = (sessionId: string) => `${PICTURES}${sessionId}`;

/** Serialize with as much scrollback as fits the budget; null if even the bare screen doesn't. */
export function serializeWithinBudget(
  serialize: (scrollback: number) => string,
  maxChars = MAX_SNAPSHOT_CHARS,
): string | null {
  for (const scrollback of SCROLLBACK_STEPS) {
    const out = serialize(scrollback);
    if (out.length <= maxChars) return out;
  }
  return null;
}

/** How a terminal looked when this page saw it last. */
export function readTermSnapshot(sessionId: string): { text: string; cols: number; rows: number } | null {
  try {
    const { data, cols, rows } = JSON.parse(memory.get(termSnapshotKey(sessionId)) ?? "{}");
    return data && cols && rows ? { text: data, cols, rows } : null;
  } catch {
    return null;
  }
}

/** Removes the snapshots of sessions that are not to `keep`. */
export function pruneTermSnapshots(keep: (sessionId: string) => boolean) {
  for (const key of memory.keys()) if (key.startsWith(PICTURES) && !keep(key.slice(PICTURES.length))) memory.drop(key);
}
