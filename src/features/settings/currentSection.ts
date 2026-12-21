import { useSyncExternalStore } from "react";
import type { SectionId } from "./sections";

let current: SectionId | null = null;
const listeners = new Set<() => void>();

/** The sidebar and the pane both follow this. Null is the list of sections on small screens. */
export function showSection(section: SectionId | null) {
  if (section === current) return;
  current = section;
  listeners.forEach((run) => run());
}

const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => listeners.delete(run);
};

export const useCurrentSection = () => useSyncExternalStore(subscribe, () => current);
