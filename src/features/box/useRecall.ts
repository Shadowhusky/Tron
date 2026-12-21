import { useRef } from "react";
import { useHistory } from "../../contexts/HistoryContext";

/** Walks through what was sent before, newest first. With something typed, only through what starts like it. */
export function useRecall() {
  const { history } = useHistory();
  const walk = useRef<{ lines: string[]; at: number } | null>(null);

  const start = (typed: string) => {
    const lines = [...new Set([...history].reverse())].filter((line) => line !== typed);
    const alike = typed.trim() ? lines.filter((line) => line.toLowerCase().startsWith(typed.toLowerCase())) : [];
    return { lines: [typed, ...(alike.length ? alike : lines)], at: 0 };
  };
  const step = (by: 1 | -1, typed: string) => {
    walk.current ??= start(typed);
    const { lines, at } = walk.current;
    const next = lines[at + by];
    if (next === undefined) return null;
    walk.current.at = at + by;
    return next;
  };

  return {
    older: (typed: string) => step(1, typed),
    newer: () => (walk.current ? step(-1, "") : null),
    /** Whatever is typed next starts a new walk. */
    forget: () => {
      walk.current = null;
    },
  };
}
