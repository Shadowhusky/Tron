import { useRef, type PointerEvent } from "react";
import { useDragControls } from "framer-motion";
import { canArmTabDrag, shouldPromoteToDrag } from "../utils/tabDrag";

/** Hands a held pointer to framer only after it has really moved, so a click never reorders. */
export function useDragGate(disabled: boolean) {
  const controls = useDragControls();
  const dragged = useRef(false);
  const arm = (e: PointerEvent) => {
    dragged.current = false;
    if (!canArmTabDrag({ button: e.button, pointerType: e.pointerType, isRenaming: disabled })) return;
    const from = e.clientY;
    const gate = new AbortController();
    const { signal } = gate;
    window.addEventListener(
      "pointermove",
      (move) => {
        if (!shouldPromoteToDrag(from, move.clientY)) return;
        gate.abort();
        dragged.current = true;
        controls.start(move);
      },
      { signal },
    );
    window.addEventListener("pointerup", () => gate.abort(), { signal });
    window.addEventListener("pointercancel", () => gate.abort(), { signal });
  };
  return { controls, dragged, arm };
}
