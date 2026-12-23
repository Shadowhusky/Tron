import { useCallback, useRef } from "react";
import { moveBelow, rollUp, unroll } from "../utils/glide";

/**
 * Opens and closes what a row holds: it is uncovered, or covered again, while what stands below makes room or comes
 * back. `prepare` belongs right before it opens. Closing takes care of itself, whoever asked for it.
 */
export function useUnfold() {
  const row = useRef<HTMLDivElement>(null);
  const settle = useRef<(() => void) | null>(null);
  const prepare = () => {
    settle.current = moveBelow(row.current!);
  };
  const body = useCallback((el: HTMLDivElement) => {
    if (settle.current) {
      settle.current();
      settle.current = null;
      unroll(el);
    }
    return () => {
      // Without its row it goes as a part of something else.
      if (!row.current) return;
      const comeBack = moveBelow(row.current);
      rollUp(el, row.current);
      queueMicrotask(comeBack);
    };
  }, []);
  return { row, body, prepare };
}
