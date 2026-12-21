import { useState, type FocusEvent, type PointerEvent } from "react";

const keyOf = (target: EventTarget) => (target as Element).closest<HTMLElement>("[data-key]")?.dataset.key ?? null;

/**
 * The one highlighted row of a list, by its `data-key`. Like in a menu, it follows the mouse and takes the
 * focus along, so Enter means what is highlighted.
 */
export function usePointed() {
  const [pointed, setPointed] = useState<string | null>(null);
  const follow = {
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || (!e.movementX && !e.movementY)) return;
      setPointed(keyOf(e.target));
      const row = (e.target as Element).closest("[data-key]");
      const focused = document.activeElement;
      if (row && focused?.matches(".connect-pick") && !row.contains(focused))
        row.querySelector<HTMLElement>(".connect-pick")?.focus({ preventScroll: true });
    },
    onPointerLeave: () => setPointed(null),
    onFocus: (e: FocusEvent) => setPointed(keyOf(e.target)),
    onBlur: () => setPointed(null),
  };
  return { pointed, setPointed, follow };
}
