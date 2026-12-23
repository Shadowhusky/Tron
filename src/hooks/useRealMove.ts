import { useCallback, useRef, type PointerEvent } from "react";

/**
 * For lists where the pointer chooses. A list that opens or changes under a resting pointer gets "moves" as well,
 * and Enter would run what happens to lie there. Only a pointer that went somewhere counts.
 */
export function useRealMove() {
  const rest = useRef("");
  return useCallback((e: PointerEvent) => {
    const now = `${e.screenX} ${e.screenY}`;
    const moved = rest.current !== "" && rest.current !== now;
    rest.current = now;
    return moved;
  }, []);
}
