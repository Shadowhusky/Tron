import { useCallback, useRef } from "react";
import { fadesOut } from "../utils/glide";

/** For a menu that is needed as an element as well. `hold` goes where the ref goes, and lets it fade when it closes. */
export function useFloating() {
  const element = useRef<HTMLDivElement>(null);
  const hold = useCallback((el: HTMLDivElement | null) => {
    element.current = el;
    const fade = fadesOut(el);
    return () => {
      element.current = null;
      fade();
    };
  }, []);
  return [element, hold] as const;
}
