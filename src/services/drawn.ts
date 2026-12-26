import { useSyncExternalStore } from "react";

/** The terminals that this page has drawn. Before that nobody here knows what runs in them. */
const drawn = new Set<string>();
const watchers = new Set<() => void>();
const watch = (then: () => void) => {
  watchers.add(then);
  return () => void watchers.delete(then);
};

export function setDrawn(sessionId: string, is: boolean) {
  if (drawn.has(sessionId) === is) return;
  if (is) drawn.add(sessionId);
  else drawn.delete(sessionId);
  watchers.forEach((then) => then());
}
export const useIsDrawn = (sessionId: string) => useSyncExternalStore(watch, () => drawn.has(sessionId));
