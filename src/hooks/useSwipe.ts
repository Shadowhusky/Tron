import { useEffect, useEffectEvent, type PointerEvent } from "react";
import { animate, type MotionValue } from "framer-motion";
import { spring } from "../utils/motion";

const SLOP = 10;
/** The system uses the edges to go back. */
const EDGE = 24;
/** How far a flick carries, in milliseconds of its own speed. */
const CARRY = 180;

const scrollsSideways = (el: Element | null, until: Element): boolean =>
  !!el && el !== until && ((el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) || scrollsSideways(el.parentElement, until));

/** Two sheets in one place: `at` goes from 0 to 1, follows a finger and settles on the side it was thrown to. */
export function useSwipe(at: MotionValue<number>, open: boolean, enabled: boolean, onOpen: (open: boolean) => void, atOnce: () => boolean) {
  const isUnseen = useEffectEvent(atOnce);
  useEffect(() => {
    if (!enabled || isUnseen()) return at.jump(open ? 1 : 0);
    const moving = animate(at, open ? 1 : 0, spring);
    return () => moving.stop();
  }, [at, enabled, open]);

  return (e: PointerEvent<HTMLElement>) => {
    const { clientX: x, clientY: y, currentTarget: frame } = e;
    if (!enabled || e.pointerType !== "touch" || x < EDGE || x > window.innerWidth - EDGE) return;
    if (scrollsSideways(e.target as Element, frame)) return;
    const watch = new AbortController();
    const { signal } = watch;
    let grabbed: { x: number; at: number } | null = null;

    window.addEventListener("pointermove", (m) => {
      if (m.pointerId !== e.pointerId) return;
      if (!grabbed) {
        const across = Math.abs(m.clientX - x);
        const down = Math.abs(m.clientY - y);
        if (Math.max(across, down) < SLOP) return;
        if (across < down * 1.3) return watch.abort();
        at.stop();
        grabbed = { x: m.clientX, at: at.get() };
      }
      const to = grabbed.at - (m.clientX - grabbed.x) / frame.clientWidth;
      const over = to < 0 ? to : to > 1 ? to - 1 : 0;
      at.set(to - over * .7);
    }, { signal });
    const letGo = () => {
      watch.abort();
      if (!grabbed) return;
      const next = at.get() + (at.getVelocity() * CARRY) / 1000 > .5;
      if (next === open) animate(at, open ? 1 : 0, spring);
      else onOpen(next);
    };
    window.addEventListener("pointerup", letGo, { signal });
    window.addEventListener("pointercancel", letGo, { signal });
  };
}
