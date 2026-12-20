import { useRef, type PointerEvent } from "react";
import type { MenuPoint } from "../components/ui/Menu";

const HOLD_MS = 480;
const SLOP_PX = 10;

/** Touch has no right button: holding still opens the same menu. */
export function useLongPress(onHold: (at: MenuPoint) => void) {
  const held = useRef(false);
  const press = (e: PointerEvent) => {
    held.current = false;
    if (e.pointerType !== "touch") return;
    const { clientX: x, clientY: y } = e;
    const watch = new AbortController();
    const { signal } = watch;
    const timer = setTimeout(() => {
      watch.abort();
      held.current = true;
      onHold({ x, y });
    }, HOLD_MS);
    signal.addEventListener("abort", () => clearTimeout(timer));
    const stop = () => watch.abort();
    window.addEventListener("pointerup", stop, { signal });
    window.addEventListener("pointercancel", stop, { signal });
    window.addEventListener("pointermove", (m) => {
      if (Math.hypot(m.clientX - x, m.clientY - y) > SLOP_PX) stop();
    }, { signal });
  };
  return { held, press };
}
